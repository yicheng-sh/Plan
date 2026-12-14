package http_controller

import (
	"time"

	"Chat/src/utils"

	"github.com/gin-gonic/gin"
)

type HealthController struct{}

func NewHealthController() *HealthController {
	return &HealthController{}
}

func (h *HealthController) Health(c *gin.Context) {
	utils.OK(c, gin.H{
		"status":    "ok",
		"service":   "chat-server",
		"version":   "1.0.0",
		"timestamp": time.Now().Unix(),
	})
}
