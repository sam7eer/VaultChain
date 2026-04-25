package utils

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
)

// HashPassword encrypts the password
func HashPassword(password string) (string, error) {
	bytes, err := bcrypt.GenerateFromPassword([]byte(password), 14)
	return string(bytes), err
}

// CheckPasswordHash verifies the password
func CheckPasswordHash(password, hash string) bool {
	err := bcrypt.CompareHashAndPassword([]byte(hash), []byte(password))
	return err == nil
}

// GenerateToken creates a simple signed token (HMAC)
func GenerateToken(email, role, name, orgID string) (string, error) {
	secret := os.Getenv("JWT_SECRET_KEY")
	if secret == "" {
		secret = "default_secret_do_not_use_in_prod"
	}

	payload := map[string]string{
		"email": email,
		"name":  name,
		"role":  role,
		"org":   orgID,
		"exp":   time.Now().Add(time.Hour * 24).Format(time.RFC3339),
	}

	jsonPayload, _ := json.Marshal(payload)
	encodedPayload := base64.RawURLEncoding.EncodeToString(jsonPayload)

	// Sign it
	h := hmac.New(sha256.New, []byte(secret))
	h.Write([]byte(encodedPayload))
	signature := base64.RawURLEncoding.EncodeToString(h.Sum(nil))

	return fmt.Sprintf("%s.%s", encodedPayload, signature), nil
}

// ValidateToken parses and verifies the token
func ValidateToken(tokenString string) (map[string]string, error) {
	secret := os.Getenv("JWT_SECRET_KEY")
	if secret == "" {
		secret = "default_secret_do_not_use_in_prod"
	}

	parts := strings.Split(tokenString, ".")
	if len(parts) != 2 {
		return nil, fmt.Errorf("invalid token format")
	}

	encodedPayload, signature := parts[0], parts[1]

	// Verify Signature
	h := hmac.New(sha256.New, []byte(secret))
	h.Write([]byte(encodedPayload))
	expectedSig := base64.RawURLEncoding.EncodeToString(h.Sum(nil))

	if signature != expectedSig {
		return nil, fmt.Errorf("invalid signature")
	}

	// Decode Payload
	jsonPayload, err := base64.RawURLEncoding.DecodeString(encodedPayload)
	if err != nil {
		return nil, err
	}

	var claims map[string]string
	if err := json.Unmarshal(jsonPayload, &claims); err != nil {
		return nil, err
	}

	// Check Expiry
	exp, _ := time.Parse(time.RFC3339, claims["exp"])
	if time.Now().After(exp) {
		return nil, fmt.Errorf("token expired")
	}

	return claims, nil
}
