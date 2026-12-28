package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"

	"github.com/spf13/viper"
)

type Config struct {
	Server    ServerConfig    `mapstructure:"server"`
	MySQL     MySQLConfig     `mapstructure:"mysql"`
	Redis     RedisConfig     `mapstructure:"redis"`
	MinIO     MinIOConfig     `mapstructure:"minio"`
	JWT       JWTConfig       `mapstructure:"jwt"`
	RateLimit RateLimitConfig `mapstructure:"rate_limit"`
	CORS      CORSConfig      `mapstructure:"cors"`
	Media     MediaConfig     `mapstructure:"media"`
	RTC       RTCConfig       `mapstructure:"rtc"`
	Push      PushConfig      `mapstructure:"push"`
}

type PushConfig struct {
	Disabled        bool   `mapstructure:"disabled"`
	Subject         string `mapstructure:"subject"`
	VAPIDPublicKey  string `mapstructure:"vapid_public_key"`
	VAPIDPrivateKey string `mapstructure:"vapid_private_key"`
}

type RTCConfig struct {
	StunURLs         []string `mapstructure:"stun_urls"`
	TurnURLs         []string `mapstructure:"turn_urls"`
	TurnUsername     string   `mapstructure:"turn_username"`
	TurnCredential   string   `mapstructure:"turn_credential"`
	TurnSharedSecret string   `mapstructure:"turn_shared_secret"`
	TurnTTLSeconds   int      `mapstructure:"turn_ttl_seconds"`
}

type MediaConfig struct {
	MaxFileSizeMB     int `mapstructure:"max_file_size_mb"`
	RetentionDays     int `mapstructure:"retention_days"`
	PresignTTLMinutes int `mapstructure:"presign_ttl_minutes"`
}

type ServerConfig struct {
	Host               string `mapstructure:"host"`
	Port               int    `mapstructure:"port"`
	Mode               string `mapstructure:"mode"`
	ReadTimeoutSec     int    `mapstructure:"read_timeout_sec"`
	WriteTimeoutSec    int    `mapstructure:"write_timeout_sec"`
	ShutdownTimeoutSec int    `mapstructure:"shutdown_timeout_sec"`
}

type MySQLConfig struct {
	Host               string `mapstructure:"host"`
	Port               int    `mapstructure:"port"`
	User               string `mapstructure:"user"`
	Password           string `mapstructure:"password"`
	Database           string `mapstructure:"database"`
	Charset            string `mapstructure:"charset"`
	MaxIdleConns       int    `mapstructure:"max_idle_conns"`
	MaxOpenConns       int    `mapstructure:"max_open_conns"`
	ConnMaxLifetimeMin int    `mapstructure:"conn_max_lifetime_min"`
}

func (m MySQLConfig) DSN() string {
	charset := m.Charset
	if charset == "" {
		charset = "utf8mb4"
	}
	return fmt.Sprintf("%s:%s@tcp(%s:%d)/%s?charset=%s&parseTime=True&loc=Local",
		m.User, m.Password, m.Host, m.Port, m.Database, charset)
}

type RedisConfig struct {
	Addr     string `mapstructure:"addr"`
	Password string `mapstructure:"password"`
	DB       int    `mapstructure:"db"`
}

type MinIOConfig struct {
	Endpoint       string `mapstructure:"endpoint"`
	AccessKey      string `mapstructure:"access_key"`
	SecretKey      string `mapstructure:"secret_key"`
	Bucket         string `mapstructure:"bucket"`
	UseSSL         bool   `mapstructure:"use_ssl"`
	PublicEndpoint string `mapstructure:"public_endpoint"`
}

type JWTConfig struct {
	Secret           string   `mapstructure:"secret"`
	AccessTTLMinutes int      `mapstructure:"access_ttl_minutes"`
	RefreshTTLHours  int      `mapstructure:"refresh_ttl_hours"`
	Whitelist        []string `mapstructure:"whitelist"`
}

type RateLimitConfig struct {
	LoginMaxAttempts   int `mapstructure:"login_max_attempts"`
	LoginWindowSeconds int `mapstructure:"login_window_seconds"`
	APIMaxRequests     int `mapstructure:"api_max_requests"`
	APIWindowSeconds   int `mapstructure:"api_window_seconds"`
}

type CORSConfig struct {
	AllowOrigins []string `mapstructure:"allow_origins"`
}

// Load reads config from path (defaulting to src/config/config.yaml) and applies CHAT_* env overrides.
func Load(configPath string) (*Config, error) {
	v := viper.New()
	if configPath != "" {
		v.SetConfigFile(configPath)
	} else {
		v.SetConfigName("config")
		v.SetConfigType("yaml")
		v.AddConfigPath("src/config")
		v.AddConfigPath("./config")
		v.AddConfigPath(".")
	}

	v.SetEnvPrefix("CHAT")
	v.SetEnvKeyReplacer(strings.NewReplacer(".", "_"))
	v.AutomaticEnv()

	if err := v.ReadInConfig(); err != nil {
		return nil, fmt.Errorf("read config failed: %w", err)
	}

	var cfg Config
	if err := v.Unmarshal(&cfg); err != nil {
		return nil, fmt.Errorf("unmarshal config failed: %w", err)
	}

	applyEnvOverrides(&cfg)
	applyDefaults(&cfg)
	return &cfg, nil
}

func applyEnvOverrides(cfg *Config) {
	if v := os.Getenv("CHAT_SERVER_HOST"); v != "" {
		cfg.Server.Host = v
	}
	if v := os.Getenv("CHAT_SERVER_PORT"); v != "" {
		if p, err := strconv.Atoi(v); err == nil {
			cfg.Server.Port = p
		}
	}
	if v := os.Getenv("CHAT_SERVER_MODE"); v != "" {
		cfg.Server.Mode = v
	}
	if v := os.Getenv("CHAT_MYSQL_HOST"); v != "" {
		cfg.MySQL.Host = v
	}
	if v := os.Getenv("CHAT_MYSQL_PORT"); v != "" {
		if p, err := strconv.Atoi(v); err == nil {
			cfg.MySQL.Port = p
		}
	}
	if v := os.Getenv("CHAT_MYSQL_USER"); v != "" {
		cfg.MySQL.User = v
	}
	if v := os.Getenv("CHAT_MYSQL_PASSWORD"); v != "" {
		cfg.MySQL.Password = v
	}
	if v := os.Getenv("CHAT_MYSQL_DATABASE"); v != "" {
		cfg.MySQL.Database = v
	}
	if v := os.Getenv("CHAT_REDIS_ADDR"); v != "" {
		cfg.Redis.Addr = v
	}
	if v := os.Getenv("CHAT_REDIS_PASSWORD"); v != "" {
		cfg.Redis.Password = v
	}
	if v := os.Getenv("CHAT_REDIS_DB"); v != "" {
		if db, err := strconv.Atoi(v); err == nil {
			cfg.Redis.DB = db
		}
	}
	if v := os.Getenv("CHAT_MINIO_ENDPOINT"); v != "" {
		cfg.MinIO.Endpoint = v
	}
	if v := os.Getenv("CHAT_MINIO_ACCESS_KEY"); v != "" {
		cfg.MinIO.AccessKey = v
	}
	if v := os.Getenv("CHAT_MINIO_SECRET_KEY"); v != "" {
		cfg.MinIO.SecretKey = v
	}
	if v := os.Getenv("CHAT_MINIO_BUCKET"); v != "" {
		cfg.MinIO.Bucket = v
	}
	if v := os.Getenv("CHAT_MINIO_USE_SSL"); v != "" {
		cfg.MinIO.UseSSL = strings.EqualFold(v, "true") || v == "1"
	}
	if v := os.Getenv("CHAT_MINIO_PUBLIC_ENDPOINT"); v != "" {
		cfg.MinIO.PublicEndpoint = v
	}
	if v := os.Getenv("CHAT_JWT_SECRET"); v != "" {
		cfg.JWT.Secret = v
	}
	if v := os.Getenv("CHAT_CORS_ALLOW_ORIGINS"); v != "" {
		parts := strings.Split(v, ",")
		origins := make([]string, 0, len(parts))
		for _, p := range parts {
			trimmed := strings.TrimSpace(p)
			if trimmed != "" {
				origins = append(origins, trimmed)
			}
		}
		if len(origins) > 0 {
			cfg.CORS.AllowOrigins = origins
		}
	}
	if v := os.Getenv("CHAT_MEDIA_MAX_FILE_SIZE_MB"); v != "" {
		if mb, err := strconv.Atoi(v); err == nil && mb > 0 {
			cfg.Media.MaxFileSizeMB = mb
		}
	}
	if v := os.Getenv("CHAT_MEDIA_RETENTION_DAYS"); v != "" {
		if days, err := strconv.Atoi(v); err == nil && days > 0 {
			cfg.Media.RetentionDays = days
		}
	}
	if v := os.Getenv("CHAT_MEDIA_PRESIGN_TTL_MINUTES"); v != "" {
		if mins, err := strconv.Atoi(v); err == nil && mins > 0 {
			cfg.Media.PresignTTLMinutes = mins
		}
	}
	if v := os.Getenv("CHAT_RTC_STUN_URLS"); v != "" {
		if urls := splitCSVNonEmpty(v); len(urls) > 0 {
			cfg.RTC.StunURLs = urls
		}
	}
	if v := os.Getenv("CHAT_RTC_TURN_URLS"); v != "" {
		cfg.RTC.TurnURLs = splitCSVNonEmpty(v)
	}
	if v := os.Getenv("CHAT_RTC_TURN_USERNAME"); v != "" {
		cfg.RTC.TurnUsername = v
	}
	if v := os.Getenv("CHAT_RTC_TURN_CREDENTIAL"); v != "" {
		cfg.RTC.TurnCredential = v
	}
	if v := os.Getenv("CHAT_RTC_TURN_SHARED_SECRET"); v != "" {
		cfg.RTC.TurnSharedSecret = v
	}
	if v := os.Getenv("CHAT_RTC_TURN_TTL_SECONDS"); v != "" {
		if ttl, err := strconv.Atoi(v); err == nil && ttl > 0 {
			cfg.RTC.TurnTTLSeconds = ttl
		}
	}
	if v := os.Getenv("CHAT_PUSH_DISABLED"); v != "" {
		cfg.Push.Disabled = strings.EqualFold(v, "true") || v == "1"
	}
	if v := os.Getenv("CHAT_PUSH_SUBJECT"); v != "" {
		cfg.Push.Subject = v
	}
	if v := os.Getenv("CHAT_PUSH_VAPID_PUBLIC_KEY"); v != "" {
		cfg.Push.VAPIDPublicKey = v
	}
	if v := os.Getenv("CHAT_PUSH_VAPID_PRIVATE_KEY"); v != "" {
		cfg.Push.VAPIDPrivateKey = v
	}
}

func splitCSVNonEmpty(raw string) []string {
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		trimmed := strings.TrimSpace(p)
		if trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func applyDefaults(cfg *Config) {
	if cfg.Server.Port == 0 {
		cfg.Server.Port = 8090
	}
	if cfg.Server.ReadTimeoutSec == 0 {
		cfg.Server.ReadTimeoutSec = 15
	}
	if cfg.Server.WriteTimeoutSec == 0 {
		cfg.Server.WriteTimeoutSec = 15
	}
	if cfg.Server.ShutdownTimeoutSec == 0 {
		cfg.Server.ShutdownTimeoutSec = 10
	}
	if cfg.JWT.AccessTTLMinutes == 0 {
		cfg.JWT.AccessTTLMinutes = 30
	}
	if cfg.JWT.RefreshTTLHours == 0 {
		cfg.JWT.RefreshTTLHours = 168
	}
	if cfg.RateLimit.LoginMaxAttempts == 0 {
		cfg.RateLimit.LoginMaxAttempts = 10
	}
	if cfg.RateLimit.LoginWindowSeconds == 0 {
		cfg.RateLimit.LoginWindowSeconds = 300
	}
	if cfg.RateLimit.APIMaxRequests == 0 {
		cfg.RateLimit.APIMaxRequests = 120
	}
	if cfg.RateLimit.APIWindowSeconds == 0 {
		cfg.RateLimit.APIWindowSeconds = 60
	}
	if cfg.Media.MaxFileSizeMB == 0 {
		cfg.Media.MaxFileSizeMB = 50
	}
	if cfg.Media.RetentionDays == 0 {
		cfg.Media.RetentionDays = 7
	}
	if cfg.Media.PresignTTLMinutes == 0 {
		cfg.Media.PresignTTLMinutes = 15
	}
	if len(cfg.RTC.StunURLs) == 0 {
		cfg.RTC.StunURLs = []string{
			"stun:stun.l.google.com:19302",
			"stun:stun1.l.google.com:19302",
		}
	}
	if cfg.RTC.TurnTTLSeconds <= 0 {
		cfg.RTC.TurnTTLSeconds = 3600
	}
}
