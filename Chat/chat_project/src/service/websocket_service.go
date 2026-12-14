package service

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"Chat/src/dao/wsdao"
	"Chat/src/global"
	"Chat/src/model/webSocket_model"
	"Chat/src/pkg/metrics"

	"github.com/google/uuid"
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

type controlRevokeEnvelope struct {
	Action            string `json:"action"`
	TargetClientMsgID string `json:"target_client_msg_id"`
}

type WebSocketService struct {
	wsDAO wsdao.WSDAO
	sink  WSGatewaySink

	routeMu        sync.RWMutex
	deliveryRoutes map[string]uint64 // server_msg_id -> sender_id for online delivery ACK routing
}

func NewWebSocketService(wsDAO wsdao.WSDAO, sink WSGatewaySink) *WebSocketService {
	return &WebSocketService{
		wsDAO:          wsDAO,
		sink:           sink,
		deliveryRoutes: make(map[string]uint64),
	}
}

func (s *WebSocketService) SetSink(sink WSGatewaySink) {
	s.sink = sink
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
	var ctrl controlRevokeEnvelope
	if err := json.Unmarshal([]byte(row.Ciphertext), &ctrl); err != nil {
		return
	}
	if ctrl.Action == "revoke" && ctrl.TargetClientMsgID != "" {
		frame, err := buildFrame(webSocket_model.EventMsgRevoke, "", webSocket_model.MsgRevokePayload{
			PeerID:            row.SenderID,
			TargetClientMsgID: ctrl.TargetClientMsgID,
			ServerMsgID:       row.ServerMsgID,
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

	// Try direct online delivery first; fall back to offline_messages table if offline.
	deliveredOnline := false
	if s.sink != nil && s.sink.IsUserOnline(payload.ToUserID) {
		deliverFrame, err := buildFrame(webSocket_model.EventMsgDeliver, "", webSocket_model.MsgDeliverPayload{
			ServerMsgID:  serverMsgID,
			ClientMsgID:  payload.ClientMsgID,
			FromUserID:   senderID,
			EnvelopeType: envType,
			Ciphertext:   payload.Ciphertext,
			CreatedAt:    now.UnixMilli(),
		})
		if err == nil && s.sink.SendToUser(payload.ToUserID, deliverFrame) {
			deliveredOnline = true
			s.rememberDeliveryRoute(serverMsgID, senderID)
		}
	}

	if !deliveredOnline {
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
				global.Logger.Errorw("写入离线密文队列失败",
					"module", "ws_service",
					"op", "save_offline",
					"err", err,
					"user_id", senderID,
					"peer_id", payload.ToUserID,
					"client_msg_id", payload.ClientMsgID,
				)
			}
			s.sendError(senderID, reqID, 50021, "离线消息暂存失败")
			metrics.WSMessagesTotal.WithLabelValues(webSocket_model.EventMsgSend, "error").Inc()
			return
		}
		serverMsgID = saved.ServerMsgID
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

	var senderID uint64
	var clientMsgID = payload.ClientMsgID
	var serverMsgID = payload.ServerMsgID
	var isControl bool

	// Attempt atomic physical deletion from offline_messages first
	deletedRow, err := s.wsDAO.AckAndDeleteOfflineMessage(ctx, receiverID, payload.ServerMsgID, payload.ClientMsgID)
	if err == nil && deletedRow != nil {
		senderID = deletedRow.SenderID
		clientMsgID = deletedRow.ClientMsgID
		serverMsgID = deletedRow.ServerMsgID
		isControl = deletedRow.EnvelopeType == webSocket_model.EnvelopeTypeControl
	} else if err != nil && !errors.Is(err, wsdao.ErrOfflineMessageNotFound) {
		if global.Logger != nil {
			global.Logger.Errorw("ACK 物理删除离线密文失败",
				"module", "ws_service",
				"op", "msg_ack",
				"err", err,
				"user_id", receiverID,
				"server_msg_id", payload.ServerMsgID,
			)
		}
	}

	// If not from offline queue, look up sender in online delivery route map
	if senderID == 0 && serverMsgID != "" {
		senderID = s.popDeliveryRoute(serverMsgID)
	}
	if senderID == 0 && payload.PeerID > 0 {
		senderID = payload.PeerID
	}

	if !isControl && senderID > 0 && s.sink != nil {
		s.sendAck(senderID, "", webSocket_model.MsgAckPayload{
			ServerMsgID: serverMsgID,
			ClientMsgID: clientMsgID,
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

	// Respect hide_read_receipt bidirectionally per PRD ("关闭后双向不可见")
	readerPrivacy, _ := s.wsDAO.GetUserPrivacy(ctx, readerID)
	if readerPrivacy.HideReadReceipt {
		return
	}
	peerPrivacy, _ := s.wsDAO.GetUserPrivacy(ctx, payload.PeerID)
	if peerPrivacy.HideReadReceipt {
		return
	}

	readAt := payload.ReadAt
	if readAt == 0 {
		readAt = time.Now().UnixMilli()
	}

	if s.sink != nil && s.sink.IsUserOnline(payload.PeerID) {
		if frame, err := buildFrame(webSocket_model.EventMsgRead, "", webSocket_model.MsgReadPayload{
			PeerID:    readerID,
			UpToMsgID: payload.UpToMsgID,
			ReadAt:    readAt,
		}); err == nil {
			s.sink.SendToUser(payload.PeerID, frame)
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
		rawCtrl, err := json.Marshal(controlRevokeEnvelope{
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

func (s *WebSocketService) rememberDeliveryRoute(serverMsgID string, senderID uint64) {
	s.routeMu.Lock()
	defer s.routeMu.Unlock()
	if len(s.deliveryRoutes) > 20000 {
		s.deliveryRoutes = make(map[string]uint64)
	}
	s.deliveryRoutes[serverMsgID] = senderID
}

func (s *WebSocketService) popDeliveryRoute(serverMsgID string) uint64 {
	s.routeMu.Lock()
	defer s.routeMu.Unlock()
	senderID := s.deliveryRoutes[serverMsgID]
	delete(s.deliveryRoutes, serverMsgID)
	return senderID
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
