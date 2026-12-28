package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"Chat/src/dao"
	"Chat/src/dao/wsdao"
	"Chat/src/global"
	"Chat/src/model/webSocket_model"
	"Chat/src/pkg/metrics"

	"github.com/google/uuid"
)

const (
	MaxCallSignalCiphertextBytes = 64 * 1024 // 64 KB max call signaling ciphertext
	recentDeliveredRingCap       = 4096
)

// WSGatewaySink abstracts active connection delivery and presence tracking implemented by theWebsocket.Hub.
type WSGatewaySink interface {
	SendToUser(userID uint64, frame webSocket_model.WSFrame) bool
	IsUserOnline(userID uint64) bool
	SetUserOnline(ctx context.Context, userID uint64, hideOnline bool)
	SetUserOffline(ctx context.Context, userID uint64, hideOnline bool)
	RefreshPresenceTTL(ctx context.Context, userID uint64, hideOnline bool)
	GetLastSeen(ctx context.Context, userID uint64) int64
}

type controlEventEnvelope struct {
	Action            string `json:"action"`
	TargetClientMsgID string `json:"target_client_msg_id,omitempty"`
	UpToMsgID         string `json:"up_to_msg_id,omitempty"`
	ReadAt            int64  `json:"read_at,omitempty"`
	ForceBurnSync     bool   `json:"force_burn_sync,omitempty"`
	BurnOnly          bool   `json:"burn_only,omitempty"`
}

// OfflineWakeupNotifier triggers 0-byte zero-knowledge Web Push wakeups when an offline peer receives ciphertext.
type OfflineWakeupNotifier interface {
	NotifyWakeupAsync(targetUserID uint64)
}

type WebSocketService struct {
	wsDAO      wsdao.WSDAO
	contactDAO dao.ContactDAO
	sink       WSGatewaySink
	wakeup     OfflineWakeupNotifier

	deliveredMu   sync.Mutex
	deliveredMap  map[string]string
	deliveredRing []string
	deliveredIdx  int
}

func NewWebSocketService(wsDAO wsdao.WSDAO, sink WSGatewaySink, contactDAO ...dao.ContactDAO) *WebSocketService {
	var cdao dao.ContactDAO
	if len(contactDAO) > 0 {
		cdao = contactDAO[0]
	}
	return &WebSocketService{
		wsDAO:         wsDAO,
		contactDAO:    cdao,
		sink:          sink,
		deliveredMap:  make(map[string]string, 256),
		deliveredRing: make([]string, recentDeliveredRingCap),
	}
}

func (s *WebSocketService) recordRecentDelivered(senderID uint64, receiverID uint64, clientMsgID string, serverMsgID string) {
	if senderID == 0 || receiverID == 0 || clientMsgID == "" || serverMsgID == "" {
		return
	}
	key := fmt.Sprintf("%d:%d:%s", senderID, receiverID, clientMsgID)
	s.deliveredMu.Lock()
	defer s.deliveredMu.Unlock()
	if _, exists := s.deliveredMap[key]; exists {
		s.deliveredMap[key] = serverMsgID
		return
	}
	if oldKey := s.deliveredRing[s.deliveredIdx]; oldKey != "" {
		delete(s.deliveredMap, oldKey)
	}
	s.deliveredRing[s.deliveredIdx] = key
	s.deliveredIdx = (s.deliveredIdx + 1) % len(s.deliveredRing)
	s.deliveredMap[key] = serverMsgID
}

func (s *WebSocketService) lookupRecentDelivered(senderID uint64, receiverID uint64, clientMsgID string) (string, bool) {
	if senderID == 0 || receiverID == 0 || clientMsgID == "" {
		return "", false
	}
	key := fmt.Sprintf("%d:%d:%s", senderID, receiverID, clientMsgID)
	s.deliveredMu.Lock()
	serverMsgID, ok := s.deliveredMap[key]
	s.deliveredMu.Unlock()
	return serverMsgID, ok
}

func (s *WebSocketService) SetSink(sink WSGatewaySink) {
	s.sink = sink
}

func (s *WebSocketService) SetWakeupNotifier(wakeup OfflineWakeupNotifier) {
	s.wakeup = wakeup
}

// OnConnect updates presence (respecting hide_online) and drains offline messages in chronological order.
func (s *WebSocketService) OnConnect(ctx context.Context, userID uint64) {
	privacy, err := s.wsDAO.GetUserPrivacy(ctx, userID)
	if err != nil && global.Logger != nil {
		global.Logger.Warnw("读取用户隐私配置失败",
			"module", "ws_service",
			"op", "on_connect",
			"err", err,
			"user_id", userID,
		)
	}

	if s.sink != nil {
		s.sink.SetUserOnline(ctx, userID, privacy.HideOnline)
	}

	offlineMsgs, err := s.wsDAO.ListOfflineMessages(ctx, userID)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("拉取离线消息队列失败",
				"module", "ws_service",
				"op", "drain_offline",
				"err", err,
				"user_id", userID,
			)
		}
		return
	}

	for _, row := range offlineMsgs {
		if row.EnvelopeType == webSocket_model.EnvelopeTypeControl {
			s.deliverOfflineControlEvent(userID, row)
			continue
		}

		frame, err := buildFrame(webSocket_model.EventMsgDeliver, "", webSocket_model.MsgDeliverPayload{
			ServerMsgID:  row.ServerMsgID,
			ClientMsgID:  row.ClientMsgID,
			FromUserID:   row.SenderID,
			EnvelopeType: row.EnvelopeType,
			Ciphertext:   row.Ciphertext,
			CreatedAt:    row.CreatedAt.UnixMilli(),
		})
		if err != nil {
			continue
		}
		if s.sink != nil {
			s.sink.SendToUser(userID, frame)
		}
	}

	if len(offlineMsgs) > 0 && global.Logger != nil {
		global.Logger.Infow("上线补偿推送离线密文完成",
			"module", "ws_service",
			"op", "drain_offline",
			"user_id", userID,
			"count", len(offlineMsgs),
		)
	}
}

func (s *WebSocketService) deliverOfflineControlEvent(userID uint64, row webSocket_model.OfflineMessage) {
	var ctrl controlEventEnvelope
	if err := json.Unmarshal([]byte(row.Ciphertext), &ctrl); err != nil {
		return
	}
	switch ctrl.Action {
	case "revoke":
		if ctrl.TargetClientMsgID == "" {
			return
		}
		frame, err := buildFrame(webSocket_model.EventMsgRevoke, "", webSocket_model.MsgRevokePayload{
			PeerID:            row.SenderID,
			TargetClientMsgID: ctrl.TargetClientMsgID,
			ServerMsgID:       row.ServerMsgID,
		})
		if err == nil && s.sink != nil {
			s.sink.SendToUser(userID, frame)
		}
	case "burn_read":
		if ctrl.UpToMsgID == "" {
			return
		}
		frame, err := buildFrame(webSocket_model.EventMsgRead, "", webSocket_model.MsgReadPayload{
			PeerID:        row.SenderID,
			UpToMsgID:     ctrl.UpToMsgID,
			ReadAt:        ctrl.ReadAt,
			ForceBurnSync: true,
			BurnOnly:      ctrl.BurnOnly,
			ServerMsgID:   row.ServerMsgID,
		})
		if err == nil && s.sink != nil {
			s.sink.SendToUser(userID, frame)
		}
	}
}

func (s *WebSocketService) OnDisconnect(ctx context.Context, userID uint64) {
	privacy, _ := s.wsDAO.GetUserPrivacy(ctx, userID)
	if s.sink != nil {
		s.sink.SetUserOffline(ctx, userID, privacy.HideOnline)
	}
}

func (s *WebSocketService) HandlePing(ctx context.Context, userID uint64, reqID string) {
	privacy, _ := s.wsDAO.GetUserPrivacy(ctx, userID)
	if s.sink != nil {
		s.sink.RefreshPresenceTTL(ctx, userID, privacy.HideOnline)
		if frame, err := buildFrame(webSocket_model.EventPong, reqID, webSocket_model.PingPongPayload{
			TS: time.Now().Unix(),
		}); err == nil {
			s.sink.SendToUser(userID, frame)
		}
	}
}

func (s *WebSocketService) HandleMsgSend(ctx context.Context, senderID uint64, reqID string, payload webSocket_model.MsgSendPayload) {
	if payload.ToUserID == 0 || payload.ClientMsgID == "" || payload.Ciphertext == "" {
		s.sendError(senderID, reqID, 40020, "消息参数不完整")
		metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventMsgSend, "invalid").Inc()
		return
	}
	if payload.ToUserID == senderID {
		s.sendError(senderID, reqID, 40021, "不能向自己发送消息")
		metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventMsgSend, "invalid").Inc()
		return
	}

	envType := payload.EnvelopeType
	if envType != webSocket_model.EnvelopeTypePreKeySignal && envType != webSocket_model.EnvelopeTypeSignal {
		envType = webSocket_model.EnvelopeTypeSignal
	}

	// Check block list via wsdao (never direct DB)
	blocked, err := s.wsDAO.IsBlockedByReceiver(ctx, payload.ToUserID, senderID)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("校验接收方拉黑状态失败",
				"module", "ws_service",
				"op", "msg_send",
				"err", err,
				"user_id", senderID,
				"peer_id", payload.ToUserID,
			)
		}
		s.sendError(senderID, reqID, 50020, "消息发送失败，请稍后重试")
		metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventMsgSend, "error").Inc()
		return
	}

	serverMsgID := generateServerMsgID()
	now := time.Now()

	// Per PRD: blocked sender's messages are silently dropped by server and never queued offline.
	if blocked {
		metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventMsgSend, "blocked").Inc()
		if global.Logger != nil {
			global.Logger.Infow("发送方已被接收方拉黑，丢弃消息且不入离线队列",
				"module", "ws_service",
				"op", "msg_send",
				"user_id", senderID,
				"peer_id", payload.ToUserID,
				"client_msg_id", payload.ClientMsgID,
			)
		}
		s.sendAck(senderID, reqID, webSocket_model.MsgAckPayload{
			ServerMsgID: serverMsgID,
			ClientMsgID: payload.ClientMsgID,
			AckType:     webSocket_model.AckTypeServerReceived,
			PeerID:      payload.ToUserID,
		})
		return
	}

	// Idempotent protection for weak-network auto-resend: if this exact (sender, receiver, client_msg_id)
	// was already delivered and client-ACKed earlier, immediately acknowledge without re-queuing or re-delivering.
	if deliveredServerMsgID, alreadyDelivered := s.lookupRecentDelivered(senderID, payload.ToUserID, payload.ClientMsgID); alreadyDelivered {
		s.sendAck(senderID, reqID, webSocket_model.MsgAckPayload{
			ServerMsgID: deliveredServerMsgID,
			ClientMsgID: payload.ClientMsgID,
			AckType:     webSocket_model.AckTypeClientDelivered,
			PeerID:      payload.ToUserID,
		})
		metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventMsgSend, "dedup_delivered").Inc()
		return
	}

	// At-least-once delivery: persist to offline_messages first regardless of online state,
	// then attempt immediate push; row is physically deleted only upon client_delivered ACK.
	saved, _, err := s.wsDAO.SaveOfflineMessage(ctx, &webSocket_model.OfflineMessage{
		ServerMsgID:  serverMsgID,
		ClientMsgID:  payload.ClientMsgID,
		SenderID:     senderID,
		ReceiverID:   payload.ToUserID,
		EnvelopeType: envType,
		Ciphertext:   payload.Ciphertext,
		CreatedAt:    now,
	})
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("写入密文暂存队列失败",
				"module", "ws_service",
				"op", "save_offline",
				"err", err,
				"user_id", senderID,
				"peer_id", payload.ToUserID,
				"client_msg_id", payload.ClientMsgID,
			)
		}
		s.sendError(senderID, reqID, 50021, "消息暂存失败")
		metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventMsgSend, "error").Inc()
		return
	}
	serverMsgID = saved.ServerMsgID
	createdAtMs := saved.CreatedAt.UnixMilli()

	if s.sink != nil && s.sink.IsUserOnline(payload.ToUserID) {
		deliverFrame, err := buildFrame(webSocket_model.EventMsgDeliver, "", webSocket_model.MsgDeliverPayload{
			ServerMsgID:  serverMsgID,
			ClientMsgID:  payload.ClientMsgID,
			FromUserID:   senderID,
			EnvelopeType: envType,
			Ciphertext:   payload.Ciphertext,
			CreatedAt:    createdAtMs,
		})
		if err == nil {
			s.sink.SendToUser(payload.ToUserID, deliverFrame)
		}
	} else if s.wakeup != nil {
		s.wakeup.NotifyWakeupAsync(payload.ToUserID)
	}

	s.sendAck(senderID, reqID, webSocket_model.MsgAckPayload{
		ServerMsgID: serverMsgID,
		ClientMsgID: payload.ClientMsgID,
		AckType:     webSocket_model.AckTypeServerReceived,
		PeerID:      payload.ToUserID,
	})
	metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventMsgSend, "ok").Inc()
}

func (s *WebSocketService) HandleMsgAck(ctx context.Context, receiverID uint64, payload webSocket_model.MsgAckPayload) {
	if payload.AckType != webSocket_model.AckTypeClientDelivered {
		return
	}
	if payload.ServerMsgID == "" && payload.ClientMsgID == "" {
		return
	}

	// Atomically locate and physically delete the persisted envelope; derive sender from DB row.
	deletedRow, err := s.wsDAO.AckAndDeleteOfflineMessage(ctx, receiverID, payload.ServerMsgID, payload.ClientMsgID)
	if err != nil {
		if !errors.Is(err, wsdao.ErrOfflineMessageNotFound) && global.Logger != nil {
			global.Logger.Errorw("ACK 物理删除密文暂存记录失败",
				"module", "ws_service",
				"op", "msg_ack",
				"err", err,
				"user_id", receiverID,
				"server_msg_id", payload.ServerMsgID,
			)
		}
		return
	}

	isControl := deletedRow.EnvelopeType == webSocket_model.EnvelopeTypeControl
	if !isControl {
		s.recordRecentDelivered(deletedRow.SenderID, receiverID, deletedRow.ClientMsgID, deletedRow.ServerMsgID)
	}
	if !isControl && deletedRow.SenderID > 0 && s.sink != nil {
		s.sendAck(deletedRow.SenderID, "", webSocket_model.MsgAckPayload{
			ServerMsgID: deletedRow.ServerMsgID,
			ClientMsgID: deletedRow.ClientMsgID,
			AckType:     webSocket_model.AckTypeClientDelivered,
			PeerID:      receiverID,
		})
	}
	metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventMsgAck, "ok").Inc()
}

func (s *WebSocketService) HandleMsgRead(ctx context.Context, readerID uint64, payload webSocket_model.MsgReadPayload) {
	if payload.PeerID == 0 || payload.UpToMsgID == "" {
		return
	}

	blocked, err := s.wsDAO.IsBlockedByReceiver(ctx, payload.PeerID, readerID)
	if err != nil || blocked {
		return
	}

	// Normal read receipts respect hide_read_receipt bidirectionally;
	// force_burn_sync (burn-after-reading) bypasses hide_read_receipt so both sides burn reliably,
	// while marking burn_only=true whenever either side hides read receipts so normal messages stay private.
	readerPrivacy, _ := s.wsDAO.GetUserPrivacy(ctx, readerID)
	peerPrivacy, _ := s.wsDAO.GetUserPrivacy(ctx, payload.PeerID)
	hideRead := readerPrivacy.HideReadReceipt || peerPrivacy.HideReadReceipt
	if !payload.ForceBurnSync && hideRead {
		return
	}
	burnOnly := payload.ForceBurnSync && hideRead

	readAt := payload.ReadAt
	if readAt == 0 {
		readAt = time.Now().UnixMilli()
	}

	delivered := false
	if s.sink != nil && s.sink.IsUserOnline(payload.PeerID) {
		if frame, err := buildFrame(webSocket_model.EventMsgRead, "", webSocket_model.MsgReadPayload{
			PeerID:        readerID,
			UpToMsgID:     payload.UpToMsgID,
			ReadAt:        readAt,
			ForceBurnSync: payload.ForceBurnSync,
			BurnOnly:      burnOnly,
		}); err == nil {
			delivered = s.sink.SendToUser(payload.PeerID, frame)
		}
	}

	// When sender is offline and burn sync is required, persist burn_read control event for replay on reconnect.
	if payload.ForceBurnSync && !delivered {
		rawCtrl, err := json.Marshal(controlEventEnvelope{
			Action:        "burn_read",
			UpToMsgID:     payload.UpToMsgID,
			ReadAt:        readAt,
			ForceBurnSync: true,
			BurnOnly:      burnOnly,
		})
		if err == nil {
			_, _, saveErr := s.wsDAO.SaveOfflineMessage(ctx, &webSocket_model.OfflineMessage{
				ServerMsgID:  generateServerMsgID(),
				ClientMsgID:  "burn_read:" + payload.UpToMsgID,
				SenderID:     readerID,
				ReceiverID:   payload.PeerID,
				EnvelopeType: webSocket_model.EnvelopeTypeControl,
				Ciphertext:   string(rawCtrl),
				CreatedAt:    time.Now(),
			})
			if saveErr != nil && global.Logger != nil {
				global.Logger.Errorw("离线阅后即焚已读控制事件入库失败",
					"module", "ws_service",
					"op", "msg_read",
					"err", saveErr,
					"user_id", readerID,
					"peer_id", payload.PeerID,
				)
			}
		}
	}
	metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventMsgRead, "ok").Inc()
}

func (s *WebSocketService) HandleMsgRevoke(ctx context.Context, senderID uint64, reqID string, payload webSocket_model.MsgRevokePayload) {
	if payload.PeerID == 0 || payload.TargetClientMsgID == "" {
		s.sendError(senderID, reqID, 40022, "撤回参数不完整")
		return
	}

	blocked, err := s.wsDAO.IsBlockedByReceiver(ctx, payload.PeerID, senderID)
	if err != nil || blocked {
		return
	}

	// Also delete any still-pending offline message so receiver never sees a revoked message
	_, _ = s.wsDAO.DeletePendingOfflineBySenderClientID(ctx, senderID, payload.PeerID, payload.TargetClientMsgID)

	delivered := false
	if s.sink != nil && s.sink.IsUserOnline(payload.PeerID) {
		if frame, err := buildFrame(webSocket_model.EventMsgRevoke, "", webSocket_model.MsgRevokePayload{
			PeerID:            senderID,
			TargetClientMsgID: payload.TargetClientMsgID,
		}); err == nil {
			delivered = s.sink.SendToUser(payload.PeerID, frame)
		}
	}

	// If peer is offline, persist control event so peer revokes locally upon reconnect
	if !delivered {
		rawCtrl, err := json.Marshal(controlEventEnvelope{
			Action:            "revoke",
			TargetClientMsgID: payload.TargetClientMsgID,
		})
		if err == nil {
			_, _, saveErr := s.wsDAO.SaveOfflineMessage(ctx, &webSocket_model.OfflineMessage{
				ServerMsgID:  generateServerMsgID(),
				ClientMsgID:  "revoke:" + payload.TargetClientMsgID,
				SenderID:     senderID,
				ReceiverID:   payload.PeerID,
				EnvelopeType: webSocket_model.EnvelopeTypeControl,
				Ciphertext:   string(rawCtrl),
				CreatedAt:    time.Now(),
			})
			if saveErr != nil && global.Logger != nil {
				global.Logger.Errorw("离线撤回控制事件入库失败",
					"module", "ws_service",
					"op", "msg_revoke",
					"err", saveErr,
					"user_id", senderID,
					"peer_id", payload.PeerID,
				)
			}
		}
	}
	metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventMsgRevoke, "ok").Inc()
}

func (s *WebSocketService) HandleTyping(ctx context.Context, senderID uint64, payload webSocket_model.TypingPayload) {
	if payload.PeerID == 0 || payload.PeerID == senderID {
		return
	}
	blocked, err := s.wsDAO.IsBlockedByReceiver(ctx, payload.PeerID, senderID)
	if err != nil || blocked {
		return
	}
	if s.sink != nil && s.sink.IsUserOnline(payload.PeerID) {
		if frame, err := buildFrame(webSocket_model.EventTyping, "", webSocket_model.TypingPayload{
			PeerID:   senderID,
			IsTyping: payload.IsTyping,
		}); err == nil {
			s.sink.SendToUser(payload.PeerID, frame)
		}
	}
}

func (s *WebSocketService) HandlePresenceQuery(ctx context.Context, requesterID uint64, reqID string, payload webSocket_model.PresenceQueryPayload) {
	if payload.PeerID == 0 || s.sink == nil {
		return
	}
	privacy, _ := s.wsDAO.GetUserPrivacy(ctx, payload.PeerID)
	resp := webSocket_model.PresencePayload{
		UserID: payload.PeerID,
	}
	if privacy.HideOnline {
		resp.Hidden = true
		resp.Online = false
		resp.LastSeen = 0
	} else {
		resp.Online = s.sink.IsUserOnline(payload.PeerID)
		resp.LastSeen = s.sink.GetLastSeen(ctx, payload.PeerID)
	}
	if frame, err := buildFrame(webSocket_model.EventPresence, reqID, resp); err == nil {
		s.sink.SendToUser(requesterID, frame)
	}
}

// HandleCallSignal relays Signal-encrypted WebRTC signaling strictly online in real time.
// Call signals are NEVER persisted to offline_messages and ciphertext is never parsed or logged.
func (s *WebSocketService) HandleCallSignal(ctx context.Context, senderID uint64, reqID string, payload webSocket_model.CallSignalPayload) {
	callID := strings.TrimSpace(payload.CallID)
	ciphertext := strings.TrimSpace(payload.Ciphertext)
	if payload.ToUserID == 0 || callID == "" || ciphertext == "" {
		s.sendError(senderID, reqID, 40030, "通话信令参数不完整")
		metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventCallSignal, "invalid").Inc()
		return
	}
	if payload.ToUserID == senderID {
		s.sendError(senderID, reqID, 40031, "不能向自己发起通话")
		metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventCallSignal, "invalid").Inc()
		return
	}
	if len(ciphertext) > MaxCallSignalCiphertextBytes {
		s.sendError(senderID, reqID, 40032, "通话信令负载超出大小限制")
		metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventCallSignal, "too_large").Inc()
		return
	}

	// Enforce mutual normal contacts & non-blocked check strictly via ContactDAO.
	if s.contactDAO != nil {
		allowed, err := s.contactDAO.AreMutualNormalContacts(ctx, senderID, payload.ToUserID)
		if err != nil {
			if global.Logger != nil {
				global.Logger.Errorw("校验通话双方好友关系失败",
					"module", "ws_service",
					"op", "call_signal",
					"err", err,
					"user_id", senderID,
					"peer_id", payload.ToUserID,
				)
			}
			s.sendError(senderID, reqID, 50030, "校验好友关系失败")
			metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventCallSignal, "error").Inc()
			return
		}
		if !allowed {
			metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventCallSignal, "forbidden").Inc()
			s.sendCallSignalResult(senderID, reqID, webSocket_model.CallSignalResultPayload{
				CallID:   callID,
				ToUserID: payload.ToUserID,
				Status:   "forbidden",
			})
			s.sendError(senderID, reqID, 40303, "仅支持向正常互为好友的联系人发起加密通话")
			return
		}
	} else {
		blocked, err := s.wsDAO.IsBlockedByReceiver(ctx, payload.ToUserID, senderID)
		if err != nil || blocked {
			metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventCallSignal, "forbidden").Inc()
			s.sendCallSignalResult(senderID, reqID, webSocket_model.CallSignalResultPayload{
				CallID:   callID,
				ToUserID: payload.ToUserID,
				Status:   "forbidden",
			})
			return
		}
	}

	envType := payload.EnvelopeType
	if envType != webSocket_model.EnvelopeTypePreKeySignal && envType != webSocket_model.EnvelopeTypeSignal {
		envType = webSocket_model.EnvelopeTypeSignal
	}
	sentAt := payload.SentAt
	if sentAt <= 0 {
		sentAt = time.Now().UnixMilli()
	}

	// Force-overwrite FromUserID with authenticated senderID to prevent spoofing.
	forward := webSocket_model.CallSignalPayload{
		CallID:       callID,
		ToUserID:     payload.ToUserID,
		FromUserID:   senderID,
		EnvelopeType: envType,
		Ciphertext:   ciphertext,
		SentAt:       sentAt,
	}
	frame, err := buildFrame(webSocket_model.EventCallSignal, "", forward)
	if err != nil {
		s.sendError(senderID, reqID, 50031, "构造通话信令帧失败")
		return
	}

	delivered := false
	if s.sink != nil {
		delivered = s.sink.SendToUser(payload.ToUserID, frame)
	}
	if !delivered {
		if s.wakeup != nil {
			s.wakeup.NotifyWakeupAsync(payload.ToUserID)
		}
		metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventCallSignal, "peer_offline").Inc()
		s.sendCallSignalResult(senderID, reqID, webSocket_model.CallSignalResultPayload{
			CallID:   callID,
			ToUserID: payload.ToUserID,
			Status:   "peer_offline",
		})
		return
	}

	metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventCallSignal, "delivered").Inc()
	if global.Logger != nil {
		global.Logger.Infow("已实时转发加密通话信令",
			"module", "ws_service",
			"op", "call_signal",
			"user_id", senderID,
			"peer_id", payload.ToUserID,
			"call_id", callID,
		)
	}
}

func (s *WebSocketService) sendCallSignalResult(targetUserID uint64, reqID string, payload webSocket_model.CallSignalResultPayload) {
	if s.sink == nil {
		return
	}
	if frame, err := buildFrame(webSocket_model.EventCallSignalResult, reqID, payload); err == nil {
		s.sink.SendToUser(targetUserID, frame)
	}
}

// CleanupExpiredOfflineMessages removes offline envelopes older than retentionDays (default 30 days).
func (s *WebSocketService) CleanupExpiredOfflineMessages(ctx context.Context, retentionDays int) (int64, error) {
	if retentionDays <= 0 {
		retentionDays = 30
	}
	cutoff := time.Now().Add(-time.Duration(retentionDays) * 24 * time.Hour)
	deleted, err := s.wsDAO.DeleteExpiredOfflineMessages(ctx, cutoff)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("定时清理超期离线密文失败",
				"module", "ws_service",
				"op", "cleanup_offline",
				"err", err,
				"retention_days", retentionDays,
			)
		}
		return 0, err
	}
	if global.Logger != nil {
		global.Logger.Infow("定时清理超期离线密文完成",
			"module", "ws_service",
			"op", "cleanup_offline",
			"deleted_count", deleted,
			"retention_days", retentionDays,
		)
	}
	return deleted, nil
}

func (s *WebSocketService) sendAck(targetUserID uint64, reqID string, payload webSocket_model.MsgAckPayload) {
	if s.sink == nil {
		return
	}
	if frame, err := buildFrame(webSocket_model.EventMsgAck, reqID, payload); err == nil {
		s.sink.SendToUser(targetUserID, frame)
	}
}

func (s *WebSocketService) sendError(targetUserID uint64, reqID string, code int, message string) {
	if s.sink == nil {
		return
	}
	if frame, err := buildFrame(webSocket_model.EventError, reqID, webSocket_model.ErrorPayload{
		Code:    code,
		Message: message,
	}); err == nil {
		s.sink.SendToUser(targetUserID, frame)
	}
}

func buildFrame(eventType, reqID string, payload interface{}) (webSocket_model.WSFrame, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return webSocket_model.WSFrame{}, err
	}
	return webSocket_model.WSFrame{
		Type:    eventType,
		ReqID:   reqID,
		Payload: raw,
	}, nil
}

func generateServerMsgID() string {
	if id, err := uuid.NewV7(); err == nil {
		return id.String()
	}
	return uuid.NewString()
}
