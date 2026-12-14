package theValidator

import (
	"regexp"

	"github.com/gin-gonic/gin/binding"
	"github.com/go-playground/validator/v10"
)

var usernameRegex = regexp.MustCompile(`^[a-zA-Z0-9_]{3,32}$`)

// IsValidUsername checks whether a username satisfies V1.0 rules (3-32 chars, letters/digits/underscore).
func IsValidUsername(username string) bool {
	return usernameRegex.MatchString(username)
}

// RegisterCustomValidators registers custom Gin struct validators.
func RegisterCustomValidators() error {
	if v, ok := binding.Validator.Engine().(*validator.Validate); ok {
		return v.RegisterValidation("chat_username", func(fl validator.FieldLevel) bool {
			return IsValidUsername(fl.Field().String())
		})
	}
	return nil
}
