package theWebsocket

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"sync"
	"time"

	"Chat/src/global"
	"Chat/src/model/webSocket_model"
	"Chat/src/pkg/metrics"

	"github.com/redis/go-redis/v9"
)

const (
	redisOnlineTTL = 90 * time.Second
)

// Hub manages active WebSocket client connections and online presence state.
type Hub struct {
	mu       sync.RWMutex
	clients  map[uint64]*Client
	lastSeen map[uint64]int64
	redis    *redis.Client
}

func NewHub(rdb *redis.Client) *Hub {
	return &Hub{
		clients:  make(map[uint64]*Client),
		lastSeen: make(map[uint64]int64),
		redis:    rdb,
	}
}

func (h *Hub) Register(client *Client) {
	h.mu.Lock()
	old, exists := h.clients[client.UserID]
	h.clients[client.UserID] = client
	activeCount := len(h.clients)
	h.mu.Unlock()

	if exists && old != nil && old != client {
		old.Close()
	}
	metrics.WSActiveConnections.Set(float64(activeCount))
}

// Unregister removes client only if it is still the active connection for that user.
func (h *Hub) Unregister(client *Client) bool {
	h.mu.Lock()
	current, exists := h.clients[client.UserID]
	removed := false
	if exists && current == client {
		delete(h.clients, client.UserID)
		removed = true
	}
	activeCount := len(h.clients)
	h.mu.Unlock()

	metrics.WSActiveConnections.Set(float64(activeCount))
	return removed
}

func (h *Hub) IsUserOnline(userID uint64) bool {
	h.mu.RLock()
	_, ok := h.clients[userID]
	h.mu.RUnlock()
	return ok
}

func (h *Hub) SendToUser(userID uint64, frame webSocket_model.WSFrame) bool {
	h.mu.RLock()
	client, ok := h.clients[userID]
	h.mu.RUnlock()
	if !ok || client == nil {
		return false
	}

	raw, err := json.Marshal(frame)
	if err != nil {
		return false
	}
	return client.Enqueue(raw)
}

func (h *Hub) SetUserOnline(ctx context.Context, userID uint64, hideOnline bool) {
	now := time.Now().UnixMilli()
	h.mu.Lock()
	if hideOnline {
		delete(h.lastSeen, userID)
	} else {
		h.lastSeen[userID] = now
	}
	h.mu.Unlock()

	if h.redis == nil {
		return
	}
	onlineKey := fmt.Sprintf("ws:online:%d", userID)
	lastSeenKey := fmt.Sprintf("ws:last_seen:%d", userID)
	if hideOnline {
		_ = h.redis.Del(ctx, onlineKey, lastSeenKey).Err()
		return
	}
	if err := h.redis.Set(ctx, onlineKey, "1", redisOnlineTTL).Err(); err != nil && global.Logger != nil {
		global.Logger.Warnw("写入 Redis 在线状态失败",
			"module", "ws_hub",
			"op", "set_online",
			"err", err,
			"user_id", userID,
		)
	}
	_ = h.redis.Set(ctx, lastSeenKey, strconv.FormatInt(now, 10), 30*24*time.Hour).Err()
}

func (h *Hub) RefreshPresenceTTL(ctx context.Context, userID uint64, hideOnline bool) {
	if hideOnline || h.redis == nil {
		return
	}
	onlineKey := fmt.Sprintf("ws:online:%d", userID)
	_ = h.redis.Set(ctx, onlineKey, "1", redisOnlineTTL).Err()
}

func (h *Hub) SetUserOffline(ctx context.Context, userID uint64, hideOnline bool) {
	now := time.Now().UnixMilli()
	h.mu.Lock()
	if hideOnline {
		delete(h.lastSeen, userID)
	} else {
		h.lastSeen[userID] = now
	}
	h.mu.Unlock()

	if h.redis == nil {
		return
	}
	onlineKey := fmt.Sprintf("ws:online:%d", userID)
	lastSeenKey := fmt.Sprintf("ws:last_seen:%d", userID)
	_ = h.redis.Del(ctx, onlineKey).Err()
	if hideOnline {
		_ = h.redis.Del(ctx, lastSeenKey).Err()
		return
	}
	_ = h.redis.Set(ctx, lastSeenKey, strconv.FormatInt(now, 10), 30*24*time.Hour).Err()
}

func (h *Hub) GetLastSeen(ctx context.Context, userID uint64) int64 {
	if h.redis != nil {
		if val, err := h.redis.Get(ctx, fmt.Sprintf("ws:last_seen:%d", userID)).Result(); err == nil {
			if ts, parseErr := strconv.ParseInt(val, 10, 64); parseErr == nil {
				return ts
			}
		}
	}
	h.mu.RLock()
	ts := h.lastSeen[userID]
	h.mu.RUnlock()
	return ts
}

func (h *Hub) DisconnectUser(ctx context.Context, userID uint64) {
	h.mu.Lock()
	client, exists := h.clients[userID]
	if exists {
		delete(h.clients, userID)
	}
	delete(h.lastSeen, userID)
	activeCount := len(h.clients)
	h.mu.Unlock()

	metrics.WSActiveConnections.Set(float64(activeCount))

	if h.redis != nil {
		onlineKey := fmt.Sprintf("ws:online:%d", userID)
		lastSeenKey := fmt.Sprintf("ws:last_seen:%d", userID)
		_ = h.redis.Del(ctx, onlineKey, lastSeenKey).Err()
	}

	if exists && client != nil {
		client.Close()
	}
}

func (h *Hub) CloseAll() {
	h.mu.Lock()
	clients := make([]*Client, 0, len(h.clients))
	for _, c := range h.clients {
		clients = append(clients, c)
	}
	h.clients = make(map[uint64]*Client)
	h.mu.Unlock()

	for _, c := range clients {
		c.Close()
	}
	metrics.WSActiveConnections.Set(0)
}
