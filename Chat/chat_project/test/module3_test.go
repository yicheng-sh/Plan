package test

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"Chat/src/config"
	"Chat/src/dao"
	"Chat/src/dao/wsdao"
	"Chat/src/global"
	"Chat/src/middleware"
	"Chat/src/model/http_model"
	"Chat/src/model/webSocket_model"
	"Chat/src/router"
	"Chat/src/router/theWebsocket"
	"Chat/src/service"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/gorilla/websocket"
	"go.uber.org/zap"
	"gorm.io/gorm"
)

type pipeListener struct {
	ch     chan net.Conn
	closed chan struct{}
	once   sync.Once
}

func newPipeListener() *pipeListener {
	return &pipeListener{
		ch:     make(chan net.Conn, 16),
		closed: make(chan struct{}),
	}
}

func (l *pipeListener) Accept() (net.Conn, error) {
	select {
	case c := <-l.ch:
		return c, nil
	case <-l.closed:
		return nil, net.ErrClosed
	}
}

func (l *pipeListener) Close() error {
	l.once.Do(func() { close(l.closed) })
	return nil
}

func (l *pipeListener) Addr() net.Addr {
	return &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 0}
}

func (l *pipeListener) DialContext(_ context.Context, _, _ string) (net.Conn, error) {
	serverConn, clientConn := net.Pipe()
	select {
	case l.ch <- serverConn:
		return clientConn, nil
	case <-l.closed:
		_ = serverConn.Close()
		_ = clientConn.Close()
		return nil, net.ErrClosed
	}
}

type module3Env struct {
	server    *httptest.Server
	listener  *pipeListener
	db        *gorm.DB
	wsHub     *theWebsocket.Hub
	wsService *service.WebSocketService
}

func setupModule3Server(t *testing.T) *module3Env {
	t.Helper()
	gin.SetMode(gin.TestMode)
	global.Logger = zap.NewNop().Sugar()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("failed to open sqlite: %v", err)
	}
	if sqlDB, err := db.DB(); err == nil {
		sqlDB.SetMaxOpenConns(1)
	}
	if err := db.AutoMigrate(&http_model.User{}, &http_model.Contact{}, &webSocket_model.OfflineMessage{}); err != nil {
		t.Fatalf("failed to migrate tables: %v", err)
	}

	cfg := &config.Config{
		Server: config.ServerConfig{Mode: gin.TestMode},
		JWT: config.JWTConfig{
			Secret:           "test-jwt-secret-key-for-module3-at-least-32-bytes",
			AccessTTLMinutes: 30,
			RefreshTTLHours:  168,
			Whitelist: []string{
				"/api/v1/health",
				"/api/v1/auth/register",
				"/api/v1/auth/login",
				"/api/v1/auth/refresh",
				"/metrics",
			},
		},
		RateLimit: config.RateLimitConfig{
			LoginMaxAttempts:   100,
			LoginWindowSeconds: 60,
			APIMaxRequests:     1000,
			APIWindowSeconds:   60,
		},
		CORS: config.CORSConfig{AllowOrigins: []string{"*"}},
	}

	userDAO := dao.NewGormUserDAO(db)
	contactDAO := dao.NewGormContactDAO(db)
	wsDAO := wsdao.NewGormWSDAO(db)
	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(nil)
	authService := service.NewAuthService(userDAO, jwtManager)
	userService := service.NewUserService(userDAO)
	contactService := service.NewContactService(contactDAO, userDAO)
	wsHub := theWebsocket.NewHub(nil)
	wsService := service.NewWebSocketService(wsDAO, wsHub)

	engine, err := router.SetupRouter(router.Dependencies{
		Config:         cfg,
		JWTManager:     jwtManager,
		RateLimiter:    rateLimiter,
		AuthService:    authService,
		UserService:    userService,
		ContactService: contactService,
		WSHub:          wsHub,
		WSService:      wsService,
	})
	if err != nil {
		t.Fatalf("SetupRouter failed: %v", err)
	}

	ln := newPipeListener()
	srv := httptest.NewUnstartedServer(engine)
	srv.Listener = ln
	srv.Start()
	t.Cleanup(func() {
		wsHub.CloseAll()
		srv.Close()
	})

	return &module3Env{
		server:    srv,
		listener:  ln,
		db:        db,
		wsHub:     wsHub,
		wsService: wsService,
	}
}

func dialWS(t *testing.T, env *module3Env, token string) *websocket.Conn {
	t.Helper()
	wsURL := "ws" + strings.TrimPrefix(env.server.URL, "http") + "/ws?token=" + token
	dialer := websocket.Dialer{
		NetDialContext: env.listener.DialContext,
	}
	conn, resp, err := dialer.Dial(wsURL, nil)
	if err != nil {
		status := 0
		if resp != nil {
			status = resp.StatusCode
		}
		t.Fatalf("failed to dial ws (status=%d): %v", status, err)
	}
	return conn
}

func sendWSFrame(t *testing.T, conn *websocket.Conn, eventType, reqID string, payload interface{}) {
	t.Helper()
	rawPayload, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal payload failed: %v", err)
	}
	frame := webSocket_model.WSFrame{
		Type:    eventType,
		ReqID:   reqID,
		Payload: rawPayload,
	}
	if err := conn.WriteJSON(frame); err != nil {
		t.Fatalf("write ws frame %s failed: %v", eventType, err)
	}
}

func readWSFrame(t *testing.T, conn *websocket.Conn, timeout time.Duration) webSocket_model.WSFrame {
	t.Helper()
	_ = conn.SetReadDeadline(time.Now().Add(timeout))
	var frame webSocket_model.WSFrame
	if err := conn.ReadJSON(&frame); err != nil {
		t.Fatalf("read ws frame failed: %v", err)
	}
	return frame
}

func expectNoWSFrame(t *testing.T, conn *websocket.Conn, wait time.Duration) {
	t.Helper()
	_ = conn.SetReadDeadline(time.Now().Add(wait))
	var frame webSocket_model.WSFrame
	if err := conn.ReadJSON(&frame); err == nil {
		t.Fatalf("expected no frame, but received type=%s payload=%s", frame.Type, string(frame.Payload))
	}
}

func countOfflineRows(t *testing.T, db *gorm.DB) int64 {
	t.Helper()
	var count int64
	if err := db.Model(&webSocket_model.OfflineMessage{}).Count(&count).Error; err != nil {
		t.Fatalf("count offline_messages failed: %v", err)
	}
	return count
}

func TestWSOnlineDeliveryAndAck(t *testing.T) {
	env := setupModule3Server(t)
	alice := registerTestUser(t, env.server.Config.Handler, "alice_ws1", "Alice")
	bob := registerTestUser(t, env.server.Config.Handler, "bob_ws1", "Bob")

	connA := dialWS(t, env, alice.Tokens.AccessToken)
	defer connA.Close()
	connB := dialWS(t, env, bob.Tokens.AccessToken)
	defer connB.Close()

	// Wait briefly for hub registration
	time.Sleep(50 * time.Millisecond)

	// Alice sends a message to online Bob
	sendWSFrame(t, connA, webSocket_model.EventMsgSend, "req-1", webSocket_model.MsgSendPayload{
		ClientMsgID:  "cmsg-online-1",
		ToUserID:     bob.User.ID,
		EnvelopeType: webSocket_model.EnvelopeTypeSignal,
		Ciphertext:   "YmFzZTY0LWNpcGhlcnRleHQ=",
	})

	// Alice receives server_received ACK
	ackServer := readWSFrame(t, connA, 2*time.Second)
	if ackServer.Type != webSocket_model.EventMsgAck {
		t.Fatalf("expected msg.ack, got %s", ackServer.Type)
	}
	var ackPayload webSocket_model.MsgAckPayload
	_ = json.Unmarshal(ackServer.Payload, &ackPayload)
	if ackPayload.AckType != webSocket_model.AckTypeServerReceived || ackPayload.ClientMsgID != "cmsg-online-1" {
		t.Fatalf("unexpected server_received ack: %+v", ackPayload)
	}

	// Bob receives msg.deliver
	deliverFrame := readWSFrame(t, connB, 2*time.Second)
	if deliverFrame.Type != webSocket_model.EventMsgDeliver {
		t.Fatalf("expected msg.deliver, got %s", deliverFrame.Type)
	}
	var deliverPayload webSocket_model.MsgDeliverPayload
	_ = json.Unmarshal(deliverFrame.Payload, &deliverPayload)
	if deliverPayload.ClientMsgID != "cmsg-online-1" || deliverPayload.FromUserID != alice.User.ID || deliverPayload.Ciphertext != "YmFzZTY0LWNpcGhlcnRleHQ=" {
		t.Fatalf("unexpected deliver payload: %+v", deliverPayload)
	}

	// V1.0.1 at-least-once guarantee: online send must persist to offline_messages BEFORE client_delivered ACK
	if got := countOfflineRows(t, env.db); got != 1 {
		t.Fatalf("expected 1 persisted offline_messages row before client_delivered ACK, got %d", got)
	}

	// Bob replies client_delivered ACK
	sendWSFrame(t, connB, webSocket_model.EventMsgAck, "req-ack-1", webSocket_model.MsgAckPayload{
		ServerMsgID: deliverPayload.ServerMsgID,
		ClientMsgID: deliverPayload.ClientMsgID,
		AckType:     webSocket_model.AckTypeClientDelivered,
	})

	// Alice receives client_delivered ACK
	ackClient := readWSFrame(t, connA, 2*time.Second)
	if ackClient.Type != webSocket_model.EventMsgAck {
		t.Fatalf("expected client_delivered msg.ack, got %s", ackClient.Type)
	}
	var clientAckPayload webSocket_model.MsgAckPayload
	_ = json.Unmarshal(ackClient.Payload, &clientAckPayload)
	if clientAckPayload.AckType != webSocket_model.AckTypeClientDelivered || clientAckPayload.ClientMsgID != "cmsg-online-1" {
		t.Fatalf("unexpected client_delivered ack: %+v", clientAckPayload)
	}

	// After client_delivered ACK, row must be physically deleted from offline_messages
	if got := countOfflineRows(t, env.db); got != 0 {
		t.Fatalf("expected 0 offline_messages rows after client_delivered ACK, got %d", got)
	}
}

func TestWSOnlineDisconnectBeforeAckRedeliversOnReconnect(t *testing.T) {
	env := setupModule3Server(t)
	alice := registerTestUser(t, env.server.Config.Handler, "alice_ws_redeliver", "Alice")
	bob := registerTestUser(t, env.server.Config.Handler, "bob_ws_redeliver", "Bob")

	connA := dialWS(t, env, alice.Tokens.AccessToken)
	defer connA.Close()
	connB1 := dialWS(t, env, bob.Tokens.AccessToken)
	time.Sleep(50 * time.Millisecond)

	// Alice sends to online Bob
	sendWSFrame(t, connA, webSocket_model.EventMsgSend, "req-redeliver-1", webSocket_model.MsgSendPayload{
		ClientMsgID:  "cmsg-redeliver-1",
		ToUserID:     bob.User.ID,
		EnvelopeType: webSocket_model.EnvelopeTypeSignal,
		Ciphertext:   "Y2lwaGVyLXJlZGVsaXZlcg==",
	})
	_ = readWSFrame(t, connA, 2*time.Second) // server_received

	// Bob receives the frame but disconnects BEFORE sending client_delivered ACK
	firstDeliver := readWSFrame(t, connB1, 2*time.Second)
	if firstDeliver.Type != webSocket_model.EventMsgDeliver {
		t.Fatalf("expected msg.deliver, got %s", firstDeliver.Type)
	}
	_ = connB1.Close()
	time.Sleep(50 * time.Millisecond)

	// Message must still be persisted in offline_messages
	if got := countOfflineRows(t, env.db); got != 1 {
		t.Fatalf("expected unacked online message to remain in offline_messages, got %d", got)
	}

	// Bob reconnects and receives the exact same message again
	connB2 := dialWS(t, env, bob.Tokens.AccessToken)
	defer connB2.Close()

	secondDeliver := readWSFrame(t, connB2, 2*time.Second)
	if secondDeliver.Type != webSocket_model.EventMsgDeliver {
		t.Fatalf("expected redelivered msg.deliver, got %s", secondDeliver.Type)
	}
	var payload webSocket_model.MsgDeliverPayload
	_ = json.Unmarshal(secondDeliver.Payload, &payload)
	if payload.ClientMsgID != "cmsg-redeliver-1" {
		t.Fatalf("expected client_msg_id cmsg-redeliver-1, got %s", payload.ClientMsgID)
	}

	// Now Bob sends client_delivered ACK -> Alice is notified and DB is emptied
	sendWSFrame(t, connB2, webSocket_model.EventMsgAck, "", webSocket_model.MsgAckPayload{
		ServerMsgID: payload.ServerMsgID,
		ClientMsgID: payload.ClientMsgID,
		AckType:     webSocket_model.AckTypeClientDelivered,
	})
	ackA := readWSFrame(t, connA, 2*time.Second)
	var ackAPayload webSocket_model.MsgAckPayload
	_ = json.Unmarshal(ackA.Payload, &ackAPayload)
	if ackAPayload.AckType != webSocket_model.AckTypeClientDelivered || ackAPayload.ClientMsgID != "cmsg-redeliver-1" {
		t.Fatalf("expected alice client_delivered ack after reconnect, got %+v", ackAPayload)
	}
	if got := countOfflineRows(t, env.db); got != 0 {
		t.Fatalf("expected 0 offline_messages rows after reconnect ACK, got %d", got)
	}
}

func TestWSOfflineBurnReadControlReplay(t *testing.T) {
	env := setupModule3Server(t)
	alice := registerTestUser(t, env.server.Config.Handler, "alice_ws_burn", "Alice")
	bob := registerTestUser(t, env.server.Config.Handler, "bob_ws_burn", "Bob")

	// Both Alice and Bob enable hide_read_receipt to prove force_burn_sync bypasses it
	for _, token := range []string{alice.Tokens.AccessToken, bob.Tokens.AccessToken} {
		w, _ := doJSONRequest(t, env.server.Config.Handler, http.MethodPatch, "/api/v1/users/me", map[string]interface{}{
			"hide_read_receipt": true,
		}, token)
		if w.Code != http.StatusOK {
			t.Fatalf("failed to set hide_read_receipt: %d", w.Code)
		}
	}

	// Only Bob is online; Alice is OFFLINE
	connB := dialWS(t, env, bob.Tokens.AccessToken)
	defer connB.Close()
	time.Sleep(50 * time.Millisecond)

	// Bob sends force_burn_sync read receipt for Alice's burn message
	sendWSFrame(t, connB, webSocket_model.EventMsgRead, "", webSocket_model.MsgReadPayload{
		PeerID:        alice.User.ID,
		UpToMsgID:     "cmsg-burn-sync-1",
		ReadAt:        time.Now().UnixMilli(),
		ForceBurnSync: true,
	})

	// Wait briefly for server handler to persist burn_read control event
	deadline := time.Now().Add(1 * time.Second)
	for countOfflineRows(t, env.db) == 0 && time.Now().Before(deadline) {
		time.Sleep(15 * time.Millisecond)
	}
	if got := countOfflineRows(t, env.db); got != 1 {
		t.Fatalf("expected 1 offline burn_read control row for offline sender, got %d", got)
	}

	// Alice comes online and immediately receives replayed msg.read with force_burn_sync=true & server_msg_id
	connA := dialWS(t, env, alice.Tokens.AccessToken)
	defer connA.Close()

	replayed := readWSFrame(t, connA, 2*time.Second)
	if replayed.Type != webSocket_model.EventMsgRead {
		t.Fatalf("expected replayed msg.read control frame, got %s", replayed.Type)
	}
	var readPayload webSocket_model.MsgReadPayload
	_ = json.Unmarshal(replayed.Payload, &readPayload)
	if readPayload.PeerID != bob.User.ID || readPayload.UpToMsgID != "cmsg-burn-sync-1" || !readPayload.ForceBurnSync || !readPayload.BurnOnly || readPayload.ServerMsgID == "" {
		t.Fatalf("unexpected replayed burn_read payload (expected BurnOnly=true): %+v", readPayload)
	}

	// Alice ACKs the control event -> offline_messages row is physically deleted
	sendWSFrame(t, connA, webSocket_model.EventMsgAck, "", webSocket_model.MsgAckPayload{
		ServerMsgID: readPayload.ServerMsgID,
		ClientMsgID: "burn_read:" + readPayload.UpToMsgID,
		AckType:     webSocket_model.AckTypeClientDelivered,
	})
	deadline = time.Now().Add(1 * time.Second)
	for countOfflineRows(t, env.db) > 0 && time.Now().Before(deadline) {
		time.Sleep(15 * time.Millisecond)
	}
	if got := countOfflineRows(t, env.db); got != 0 {
		t.Fatalf("expected 0 offline_messages rows after burn_read ACK, got %d", got)
	}
}

func TestWSOnlineBurnReadPropagatesBurnOnlyPrivacyFlag(t *testing.T) {
	env := setupModule3Server(t)
	alice := registerTestUser(t, env.server.Config.Handler, "alice_ws_bo", "Alice")
	bob := registerTestUser(t, env.server.Config.Handler, "bob_ws_bo", "Bob")

	connA := dialWS(t, env, alice.Tokens.AccessToken)
	defer connA.Close()
	connB := dialWS(t, env, bob.Tokens.AccessToken)
	defer connB.Close()
	time.Sleep(50 * time.Millisecond)

	// Case 1: Neither side hides read receipts -> force_burn_sync frame has BurnOnly=false
	sendWSFrame(t, connB, webSocket_model.EventMsgRead, "", webSocket_model.MsgReadPayload{
		PeerID:        alice.User.ID,
		UpToMsgID:     "cmsg-bo-1",
		ReadAt:        time.Now().UnixMilli(),
		ForceBurnSync: true,
	})
	frame1 := readWSFrame(t, connA, 2*time.Second)
	var p1 webSocket_model.MsgReadPayload
	_ = json.Unmarshal(frame1.Payload, &p1)
	if !p1.ForceBurnSync || p1.BurnOnly {
		t.Fatalf("expected ForceBurnSync=true, BurnOnly=false when hide_read_receipt is off, got %+v", p1)
	}

	// Case 2: Reader Bob enables hide_read_receipt -> online force_burn_sync MUST carry BurnOnly=true
	w, _ := doJSONRequest(t, env.server.Config.Handler, http.MethodPatch, "/api/v1/users/me", map[string]interface{}{
		"hide_read_receipt": true,
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("failed to set hide_read_receipt on bob: %d", w.Code)
	}

	sendWSFrame(t, connB, webSocket_model.EventMsgRead, "", webSocket_model.MsgReadPayload{
		PeerID:        alice.User.ID,
		UpToMsgID:     "cmsg-bo-2",
		ReadAt:        time.Now().UnixMilli(),
		ForceBurnSync: true,
	})
	frame2 := readWSFrame(t, connA, 2*time.Second)
	var p2 webSocket_model.MsgReadPayload
	_ = json.Unmarshal(frame2.Payload, &p2)
	if !p2.ForceBurnSync || !p2.BurnOnly || p2.UpToMsgID != "cmsg-bo-2" {
		t.Fatalf("expected ForceBurnSync=true, BurnOnly=true when reader hides read receipts, got %+v", p2)
	}
}

func TestWSOfflineQueueOrderAndAckPhysicalDelete(t *testing.T) {
	env := setupModule3Server(t)
	alice := registerTestUser(t, env.server.Config.Handler, "alice_ws2", "Alice")
	bob := registerTestUser(t, env.server.Config.Handler, "bob_ws2", "Bob")

	connA := dialWS(t, env, alice.Tokens.AccessToken)
	defer connA.Close()

	// Bob is OFFLINE; Alice sends 5 messages sequentially
	for i := 1; i <= 5; i++ {
		cid := fmt.Sprintf("offline-msg-%d", i)
		sendWSFrame(t, connA, webSocket_model.EventMsgSend, cid, webSocket_model.MsgSendPayload{
			ClientMsgID:  cid,
			ToUserID:     bob.User.ID,
			EnvelopeType: webSocket_model.EnvelopeTypeSignal,
			Ciphertext:   fmt.Sprintf("cipher-%d", i),
		})
		ack := readWSFrame(t, connA, 2*time.Second)
		if ack.Type != webSocket_model.EventMsgAck {
			t.Fatalf("expected server_received ack for msg %d, got %s", i, ack.Type)
		}
		time.Sleep(5 * time.Millisecond)
	}

	// Verify 5 offline records exist in DB
	if got := countOfflineRows(t, env.db); got != 5 {
		t.Fatalf("expected 5 offline_messages rows, got %d", got)
	}

	// Bob connects and receives all 5 messages in strict chronological order
	connB := dialWS(t, env, bob.Tokens.AccessToken)
	defer connB.Close()

	for i := 1; i <= 5; i++ {
		frame := readWSFrame(t, connB, 2*time.Second)
		if frame.Type != webSocket_model.EventMsgDeliver {
			t.Fatalf("msg %d: expected msg.deliver, got %s", i, frame.Type)
		}
		var d webSocket_model.MsgDeliverPayload
		_ = json.Unmarshal(frame.Payload, &d)
		expectedID := fmt.Sprintf("offline-msg-%d", i)
		if d.ClientMsgID != expectedID {
			t.Fatalf("out of order offline delivery: expected %s, got %s", expectedID, d.ClientMsgID)
		}

		// Bob sends client_delivered ACK
		sendWSFrame(t, connB, webSocket_model.EventMsgAck, "", webSocket_model.MsgAckPayload{
			ServerMsgID: d.ServerMsgID,
			ClientMsgID: d.ClientMsgID,
			AckType:     webSocket_model.AckTypeClientDelivered,
		})

		// Alice gets notified of client_delivered
		ackA := readWSFrame(t, connA, 2*time.Second)
		var ackAPayload webSocket_model.MsgAckPayload
		_ = json.Unmarshal(ackA.Payload, &ackAPayload)
		if ackAPayload.AckType != webSocket_model.AckTypeClientDelivered || ackAPayload.ClientMsgID != expectedID {
			t.Fatalf("expected alice client_delivered for %s, got %+v", expectedID, ackAPayload)
		}
	}

	// After all 5 ACKs, offline_messages table must be completely empty (physically deleted)
	if got := countOfflineRows(t, env.db); got != 0 {
		t.Fatalf("expected 0 offline_messages rows after ACK deletion, got %d", got)
	}
}

func TestWSBlockDropsMessageWithoutOfflineQueue(t *testing.T) {
	env := setupModule3Server(t)
	alice := registerTestUser(t, env.server.Config.Handler, "alice_ws3", "Alice")
	bob := registerTestUser(t, env.server.Config.Handler, "bob_ws3", "Bob")

	// Bob blocks Alice via REST API
	w, _ := doJSONRequest(t, env.server.Config.Handler, http.MethodPatch, fmt.Sprintf("/api/v1/contacts/%d", alice.User.ID), map[string]int8{
		"status": http_model.ContactStatusBlocked,
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("block failed: %d (%s)", w.Code, w.Body.String())
	}

	connA := dialWS(t, env, alice.Tokens.AccessToken)
	defer connA.Close()

	// Alice sends while Bob is offline -> must be dropped and NOT enter offline_messages
	sendWSFrame(t, connA, webSocket_model.EventMsgSend, "blk-1", webSocket_model.MsgSendPayload{
		ClientMsgID:  "blocked-offline-1",
		ToUserID:     bob.User.ID,
		EnvelopeType: webSocket_model.EnvelopeTypeSignal,
		Ciphertext:   "should-be-dropped",
	})
	_ = readWSFrame(t, connA, 2*time.Second) // server_received anti-oracle ack

	if got := countOfflineRows(t, env.db); got != 0 {
		t.Fatalf("blocked sender message must not enter offline_messages, got %d rows", got)
	}

	// Bob comes online and Alice sends again -> Bob must receive nothing
	connB := dialWS(t, env, bob.Tokens.AccessToken)
	defer connB.Close()
	time.Sleep(50 * time.Millisecond)

	sendWSFrame(t, connA, webSocket_model.EventMsgSend, "blk-2", webSocket_model.MsgSendPayload{
		ClientMsgID:  "blocked-online-1",
		ToUserID:     bob.User.ID,
		EnvelopeType: webSocket_model.EnvelopeTypeSignal,
		Ciphertext:   "should-be-dropped-online",
	})
	_ = readWSFrame(t, connA, 2*time.Second)

	expectNoWSFrame(t, connB, 250*time.Millisecond)
	if got := countOfflineRows(t, env.db); got != 0 {
		t.Fatalf("expected 0 offline rows after blocked online send, got %d", got)
	}
}

func TestWSBidirectionalRevokeReadReceiptAndTyping(t *testing.T) {
	env := setupModule3Server(t)
	alice := registerTestUser(t, env.server.Config.Handler, "alice_ws4", "Alice")
	bob := registerTestUser(t, env.server.Config.Handler, "bob_ws4", "Bob")

	connA := dialWS(t, env, alice.Tokens.AccessToken)
	defer connA.Close()
	connB := dialWS(t, env, bob.Tokens.AccessToken)
	defer connB.Close()
	time.Sleep(50 * time.Millisecond)

	// Typing event forwarding
	sendWSFrame(t, connA, webSocket_model.EventTyping, "", webSocket_model.TypingPayload{
		PeerID:   bob.User.ID,
		IsTyping: true,
	})
	typingFrame := readWSFrame(t, connB, 2*time.Second)
	if typingFrame.Type != webSocket_model.EventTyping {
		t.Fatalf("expected typing frame, got %s", typingFrame.Type)
	}

	// Read receipt forwarded when hide_read_receipt is false
	sendWSFrame(t, connB, webSocket_model.EventMsgRead, "", webSocket_model.MsgReadPayload{
		PeerID:    alice.User.ID,
		UpToMsgID: "cmsg-read-1",
		ReadAt:    time.Now().UnixMilli(),
	})
	readFrame := readWSFrame(t, connA, 2*time.Second)
	if readFrame.Type != webSocket_model.EventMsgRead {
		t.Fatalf("expected msg.read frame, got %s", readFrame.Type)
	}

	// Enable hide_read_receipt for Bob -> subsequent msg.read must NOT be forwarded
	w, _ := doJSONRequest(t, env.server.Config.Handler, http.MethodPatch, "/api/v1/users/me", map[string]interface{}{
		"hide_read_receipt": true,
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("failed to update hide_read_receipt: %d", w.Code)
	}
	sendWSFrame(t, connB, webSocket_model.EventMsgRead, "", webSocket_model.MsgReadPayload{
		PeerID:    alice.User.ID,
		UpToMsgID: "cmsg-read-2",
	})
	expectNoWSFrame(t, connA, 200*time.Millisecond)

	// Online bidirectional revoke
	sendWSFrame(t, connA, webSocket_model.EventMsgRevoke, "rev-1", webSocket_model.MsgRevokePayload{
		PeerID:            bob.User.ID,
		TargetClientMsgID: "target-revoke-online",
	})
	revFrame := readWSFrame(t, connB, 2*time.Second)
	if revFrame.Type != webSocket_model.EventMsgRevoke {
		t.Fatalf("expected msg.revoke frame, got %s", revFrame.Type)
	}
	var revPayload webSocket_model.MsgRevokePayload
	_ = json.Unmarshal(revFrame.Payload, &revPayload)
	if revPayload.TargetClientMsgID != "target-revoke-online" || revPayload.PeerID != alice.User.ID {
		t.Fatalf("unexpected revoke payload: %+v", revPayload)
	}
}

func TestCleanupExpiredOfflineMessages(t *testing.T) {
	env := setupModule3Server(t)

	oldMsg := webSocket_model.OfflineMessage{
		ServerMsgID:  "old-msg-1",
		ClientMsgID:  "c-old-1",
		SenderID:     1,
		ReceiverID:   2,
		EnvelopeType: webSocket_model.EnvelopeTypeSignal,
		Ciphertext:   "old",
		CreatedAt:    time.Now().Add(-31 * 24 * time.Hour),
	}
	freshMsg := webSocket_model.OfflineMessage{
		ServerMsgID:  "fresh-msg-1",
		ClientMsgID:  "c-fresh-1",
		SenderID:     1,
		ReceiverID:   2,
		EnvelopeType: webSocket_model.EnvelopeTypeSignal,
		Ciphertext:   "fresh",
		CreatedAt:    time.Now().Add(-24 * time.Hour),
	}
	if err := env.db.Create(&oldMsg).Error; err != nil {
		t.Fatalf("insert old msg failed: %v", err)
	}
	if err := env.db.Create(&freshMsg).Error; err != nil {
		t.Fatalf("insert fresh msg failed: %v", err)
	}

	deleted, err := env.wsService.CleanupExpiredOfflineMessages(context.Background(), 30)
	if err != nil {
		t.Fatalf("cleanup failed: %v", err)
	}
	if deleted != 1 {
		t.Fatalf("expected 1 expired offline message deleted, got %d", deleted)
	}
	if remaining := countOfflineRows(t, env.db); remaining != 1 {
		t.Fatalf("expected 1 fresh offline message remaining, got %d", remaining)
	}
}
