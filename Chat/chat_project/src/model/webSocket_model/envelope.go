package webSocket_model

import "encoding/json"

const (
	EventPing          = "ping"
	EventPong          = "pong"
	EventMsgSend       = "msg.send"
	EventMsgDeliver    = "msg.deliver"
	EventMsgAck        = "msg.ack"
	EventMsgRead       = "msg.read"
	EventMsgRevoke     = "msg.revoke"
	EventTyping        = "typing"
	EventPresenceQuery   = "presence.query"
	EventPresence        = "presence"
	EventContactRequest   = "contact_request"
	EventContactAccepted  = "contact_accepted"
	EventCallSignal       = "call.signal"
	EventCallSignalResult = "call.signal.result"
	EventError            = "error"

	AckTypeServerReceived  = "server_received"
	AckTypeClientDelivered = "client_delivered"
)

// WSFrame is the unified JSON frame envelope for all WebSocket communication.
type WSFrame struct {
	Type    string          `json:"type"`
	ReqID   string          `json:"req_id,omitempty"`
	Payload json.RawMessage `json:"payload,omitempty"`
}

type PingPongPayload struct {
	TS int64 `json:"ts"`
}

type MsgSendPayload struct {
	ClientMsgID  string `json:"client_msg_id"`
	ToUserID     uint64 `json:"to_user_id"`
	EnvelopeType int8   `json:"envelope_type"`
	Ciphertext   string `json:"ciphertext"`
}

type MsgDeliverPayload struct {
	ServerMsgID  string `json:"server_msg_id"`
	ClientMsgID  string `json:"client_msg_id"`
	FromUserID   uint64 `json:"from_user_id"`
	EnvelopeType int8   `json:"envelope_type"`
	Ciphertext   string `json:"ciphertext"`
	CreatedAt    int64  `json:"created_at"`
}

type MsgAckPayload struct {
	ServerMsgID string `json:"server_msg_id,omitempty"`
	ClientMsgID string `json:"client_msg_id,omitempty"`
	AckType     string `json:"ack_type"`
	PeerID      uint64 `json:"peer_id,omitempty"`
}

type MsgReadPayload struct {
	PeerID        uint64 `json:"peer_id"`
	UpToMsgID     string `json:"up_to_msg_id"`
	ReadAt        int64  `json:"read_at"`
	ForceBurnSync bool   `json:"force_burn_sync,omitempty"`
	BurnOnly      bool   `json:"burn_only,omitempty"`
	ServerMsgID   string `json:"server_msg_id,omitempty"`
}

type MsgRevokePayload struct {
	PeerID            uint64 `json:"peer_id"`
	TargetClientMsgID string `json:"target_client_msg_id"`
	ServerMsgID       string `json:"server_msg_id,omitempty"`
}

type TypingPayload struct {
	PeerID   uint64 `json:"peer_id"`
	IsTyping bool   `json:"is_typing"`
}

type PresenceQueryPayload struct {
	PeerID uint64 `json:"peer_id"`
}

type PresencePayload struct {
	UserID   uint64 `json:"user_id"`
	Online   bool   `json:"online"`
	LastSeen int64  `json:"last_seen"`
	Hidden   bool   `json:"hidden,omitempty"`
}

type ContactRequestEventPayload struct {
	RequestID  uint64 `json:"request_id"`
	FromUserID uint64 `json:"from_user_id"`
	Username   string `json:"username"`
	Nickname   string `json:"nickname"`
	AvatarURL  string `json:"avatar_url"`
	Message    string `json:"message"`
	CreatedAt  int64  `json:"created_at"`
}

type ContactAcceptedEventPayload struct {
	RequestID uint64 `json:"request_id"`
	PeerID    uint64 `json:"peer_id"`
	Username  string `json:"username"`
	Nickname  string `json:"nickname"`
	AvatarURL string `json:"avatar_url"`
	AcceptedAt int64 `json:"accepted_at"`
}

type CallSignalPayload struct {
	CallID       string `json:"call_id"`
	ToUserID     uint64 `json:"to_user_id,omitempty"`
	FromUserID   uint64 `json:"from_user_id,omitempty"`
	EnvelopeType int8   `json:"envelope_type"`
	Ciphertext   string `json:"ciphertext"`
	SentAt       int64  `json:"sent_at,omitempty"`
}

type CallSignalResultPayload struct {
	CallID   string `json:"call_id"`
	ToUserID uint64 `json:"to_user_id"`
	Status   string `json:"status"`
}

type ErrorPayload struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}
