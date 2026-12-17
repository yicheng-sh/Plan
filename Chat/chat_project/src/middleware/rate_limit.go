package middleware

import (
	"context"
	"fmt"
	"net/http"
	"sync"
	"time"

	"Chat/src/global"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
)

const (
	defaultMemoryCleanupThreshold = 2048
	defaultMemoryCleanupInterval  = 2 * time.Minute
)

// RateLimiter provides fixed-window rate limiting backed by Redis, with an in-memory fallback.
type RateLimiter struct {
	redis            *redis.Client
	mu               sync.Mutex
	counts           map[string]*memoryBucket
	cleanupThreshold int
	cleanupInterval  time.Duration
	lastCleanup      time.Time
}

type memoryBucket struct {
	count     int64
	expiresAt time.Time
}

func NewRateLimiter(rdb *redis.Client) *RateLimiter {
	return &RateLimiter{
		redis:            rdb,
		counts:           make(map[string]*memoryBucket),
		cleanupThreshold: defaultMemoryCleanupThreshold,
		cleanupInterval:  defaultMemoryCleanupInterval,
		lastCleanup:      time.Now(),
	}
}

// Allow checks if the given key has remaining quota within window.
func (rl *RateLimiter) Allow(ctx context.Context, key string, limit int, window time.Duration) (bool, error) {
	if limit <= 0 || window <= 0 {
		return true, nil
	}

	if rl.redis != nil {
		count, err := rl.redis.Incr(ctx, key).Result()
		if err == nil {
			if count == 1 {
				_ = rl.redis.Expire(ctx, key, window).Err()
			}
			return count <= int64(limit), nil
		}
		if global.Logger != nil {
			global.Logger.Warnw("Redis 限流器不可用，降级为内存限流",
				"module", "middleware",
				"op", "rate_limit",
				"err", err,
				"key", key,
			)
		}
	}

	return rl.allowMemory(key, limit, window), nil
}

func (rl *RateLimiter) allowMemory(key string, limit int, window time.Duration) bool {
	rl.mu.Lock()
	defer rl.mu.Unlock()

	now := time.Now()
	if len(rl.counts) >= rl.cleanupThreshold || now.Sub(rl.lastCleanup) >= rl.cleanupInterval {
		rl.purgeExpiredLocked(now)
	}

	b, exists := rl.counts[key]
	if !exists || now.After(b.expiresAt) {
		rl.counts[key] = &memoryBucket{
			count:     1,
			expiresAt: now.Add(window),
		}
		return true
	}

	b.count++
	return b.count <= int64(limit)
}

func (rl *RateLimiter) purgeExpiredLocked(now time.Time) int {
	removed := 0
	for k, bucket := range rl.counts {
		if now.After(bucket.expiresAt) {
			delete(rl.counts, k)
			removed++
		}
	}
	rl.lastCleanup = now
	return removed
}

// CleanupExpiredMemoryBuckets removes expired in-memory fallback buckets and returns the removed count.
func (rl *RateLimiter) CleanupExpiredMemoryBuckets(now time.Time) int {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	return rl.purgeExpiredLocked(now)
}

// MemoryBucketCount returns the current number of active in-memory fallback buckets.
func (rl *RateLimiter) MemoryBucketCount() int {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	return len(rl.counts)
}

// LimitByIP returns a Gin middleware limiting requests per client IP for a given scope.
func (rl *RateLimiter) LimitByIP(scope string, maxRequests int, windowSeconds int) gin.HandlerFunc {
	window := time.Duration(windowSeconds) * time.Second
	return func(c *gin.Context) {
		key := fmt.Sprintf("ratelimit:%s:%s", scope, c.ClientIP())
		allowed, _ := rl.Allow(c.Request.Context(), key, maxRequests, window)
		if !allowed {
			if global.Logger != nil {
				global.Logger.Warnw("触发接口限流",
					"module", "middleware",
					"op", "rate_limit",
					"scope", scope,
					"client_ip", c.ClientIP(),
				)
			}
			utils.Fail(c, http.StatusTooManyRequests, 42901, "请求过于频繁，请稍后再试")
			c.Abort()
			return
		}
		c.Next()
	}
}
