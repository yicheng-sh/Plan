package websocket_controller

import (
	"context"
	"encoding/json"

	"Chat/src/global"
	"Chat/src/model/webSocket_model"
	"Chat/src/service"
)

type WSController struct {
	wsService *service.WebSocketService
}

func NewWSController(wsService *service.WebSocketService) *WSController {
	return &WSController{wsService: wsService}
}

func (c *WSController) OnConnect(ctx context.Context, userID uint64) {
	c.wsService.OnConnect(ctx, userID)
}

func (c *WSController) OnDisconnect(ctx context.Context, userID uint64) {
	c.wsService.OnDisconnect(ctx, userID)
}

// Dispatch parses a raw WebSocket JSON frame and delegates it to WebSocketService.
func (c *WSController) Dispatch(ctx context.Context, userID uint64, raw []byte) {
	var frame webSocket_model.WSFrame
	if err := json.Unmarshal(raw, &frame); err != nil {
		if global.Logger != nil {
			global.Logger.Warnw("解析 WebSocket 帧失败",
				"module", "ws_controller",
				"op", "dispatch",
				"err", err,
				"user_id", userID,
			)
		}
		return
	}

	switch frame.Type {
	case webSocket_model.EventPing:
		c.wsService.HandlePing(ctx, userID, frame.ReqID)
	case webSocket_model.EventPong:
		// Client pong received; read deadline already refreshed by Client.readPump.
	case webSocket_model.EventMsgSend:
		var payload webSocket_model.MsgSendPayload
		if err := json.Unmarshal(frame.Payload, &payload); err != nil {
			return
		}
		c.wsService.HandleMsgSend(ctx, userID, frame.ReqID, payload)
	case webSocket_model.EventMsgAck:
		var payload webSocket_model.MsgAckPayload
		if err := json.Unmarshal(frame.Payload, &payload); err != nil {
			return
		}
		c.wsService.HandleMsgAck(ctx, userID, payload)
	case webSocket_model.EventMsgRead:
		var payload webSocket_model.MsgReadPayload
		if err := json.Unmarshal(frame.Payload, &payload); err != nil {
			return
		}
		c.wsService.HandleMsgRead(ctx, userID, payload)
	case webSocket_model.EventMsgRevoke:
		var payload webSocket_model.MsgRevokePayload
		if err := json.Unmarshal(frame.Payload, &payload); err != nil {
			return
		}
		c.wsService.HandleMsgRevoke(ctx, userID, frame.ReqID, payload)
	case webSocket_model.EventTyping:
		var payload webSocket_model.TypingPayload
		if err := json.Unmarshal(frame.Payload, &payload); err != nil {
			return
		}
		c.wsService.HandleTyping(ctx, userID, payload)
	case webSocket_model.EventPresenceQuery:
		var payload webSocket_model.PresenceQueryPayload
		if err := json.Unmarshal(frame.Payload, &payload); err != nil {
			return
		}
		c.wsService.HandlePresenceQuery(ctx, userID, frame.ReqID, payload)
	case webSocket_model.EventCallSignal:
		var payload webSocket_model.CallSignalPayload
		if err := json.Unmarshal(frame.Payload, &payload); err != nil {
			return
		}
		c.wsService.HandleCallSignal(ctx, userID, frame.ReqID, payload)
	default:
		if global.Logger != nil {
			global.Logger.Warnw("收到未知 WebSocket 事件类型",
				"module", "ws_controller",
				"op", "dispatch",
				"user_id", userID,
				"event_type", frame.Type,
			)
		}
	}
}
