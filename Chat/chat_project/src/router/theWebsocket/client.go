package theWebsocket

import (
	"context"
	"sync"
	"time"

	"Chat/src/api/websocket_controller"
	"Chat/src/global"

	"github.com/gorilla/websocket"
)

const (
	writeWait      = 10 * time.Second
	pongWait       = 75 * time.Second
	pingPeriod     = 30 * time.Second
	maxMessageSize = 256 * 1024 // 256 KB per ciphertext frame
	sendBufferSize = 128
)

type Client struct {
	UserID     uint64
	hub        *Hub
	controller *websocket_controller.WSController
	conn       *websocket.Conn
	send       chan []byte
	closeOnce  sync.Once
	closed     bool
	mu         sync.Mutex
}

func NewClient(userID uint64, hub *Hub, controller *websocket_controller.WSController, conn *websocket.Conn) *Client {
	return &Client{
		UserID:     userID,
		hub:        hub,
		controller: controller,
		conn:       conn,
		send:       make(chan []byte, sendBufferSize),
	}
}

func (c *Client) Enqueue(payload []byte) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return false
	}
	select {
	case c.send <- payload:
		return true
	default:
		if global.Logger != nil {
			global.Logger.Warnw("客户端发送缓冲区已满，丢弃帧",
				"module", "ws_client",
				"op", "enqueue",
				"user_id", c.UserID,
			)
		}
		return false
	}
}

func (c *Client) Close() {
	c.closeOnce.Do(func() {
		c.mu.Lock()
		c.closed = true
		close(c.send)
		c.mu.Unlock()
		_ = c.conn.Close()
	})
}

func (c *Client) ReadPump() {
	defer func() {
		if r := recover(); r != nil && global.Logger != nil {
			global.Logger.Errorw("WebSocket 读协程发生未捕获异常",
				"module", "ws_client",
				"op", "read_pump",
				"recover", r,
				"user_id", c.UserID,
			)
		}
		removed := c.hub.Unregister(c)
		c.Close()
		if removed && c.controller != nil {
			c.controller.OnDisconnect(context.Background(), c.UserID)
		}
	}()

	c.conn.SetReadLimit(maxMessageSize)
	_ = c.conn.SetReadDeadline(time.Now().Add(pongWait))
	c.conn.SetPongHandler(func(string) error {
		_ = c.conn.SetReadDeadline(time.Now().Add(pongWait))
		return nil
	})

	for {
		_, message, err := c.conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseGoingAway, websocket.CloseNormalClosure, websocket.CloseAbnormalClosure) {
				if global.Logger != nil {
					global.Logger.Warnw("WebSocket 读取连接异常关闭",
						"module", "ws_client",
						"op", "read_pump",
						"err", err,
						"user_id", c.UserID,
					)
				}
			}
			break
		}

		// Any valid inbound frame refreshes read deadline
		_ = c.conn.SetReadDeadline(time.Now().Add(pongWait))
		if c.controller != nil {
			c.controller.Dispatch(context.Background(), c.UserID, message)
		}
	}
}

func (c *Client) WritePump() {
	ticker := time.NewTicker(pingPeriod)
	defer func() {
		if r := recover(); r != nil && global.Logger != nil {
			global.Logger.Errorw("WebSocket 写协程发生未捕获异常",
				"module", "ws_client",
				"op", "write_pump",
				"recover", r,
				"user_id", c.UserID,
			)
		}
		ticker.Stop()
		c.Close()
	}()

	for {
		select {
		case message, ok := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if !ok {
				_ = c.conn.WriteMessage(websocket.CloseMessage, []byte{})
				return
			}
			if err := c.conn.WriteMessage(websocket.TextMessage, message); err != nil {
				return
			}
		case <-ticker.C:
			_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}
