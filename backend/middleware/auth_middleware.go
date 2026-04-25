package middleware

import (
	"context"
	"log"
	"net/http"
	"strings"
	"vault-chain/backend/database"
	"vault-chain/backend/utils" // Ensure this is imported

	"github.com/gin-gonic/gin"
)

func SimpleAuthMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		// 1. Get Token from Header (Bearer Token)
		authHeader := c.GetHeader("Authorization")
		var tokenString string

		// Check Authorization header
		if authHeader != "" && len(authHeader) > 7 && strings.HasPrefix(authHeader, "Bearer ") {
			tokenString = authHeader[7:]
		}

		// Fallback for query param (often used for viewing files in iframes)
		if tokenString == "" {
			tokenString = c.Query("token")
		}

		if tokenString == "" {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "Authorization token missing"})
			c.Abort()
			return
		}

		// 2. Validate the JWT Token
		claims, err := utils.ValidateToken(tokenString)
		if err != nil {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid or expired session token"})
			c.Abort()
			return
		}

		// Extract email from validated claims
		userEmail := claims["email"]

		// 3. Fetch User ID and Org ID from Database
		// Even though we have claims, we query the DB to ensure the user
		// hasn't been banned/deleted since the token was issued.
		var userID string
		var orgID string
		var role string

		err = database.DB.QueryRow(context.Background(),
			"SELECT id, organization_id, role FROM users WHERE email=$1",
			strings.ToLower(userEmail)).Scan(&userID, &orgID, &role)

		if err != nil {
			log.Printf("Auth Error: User %s not found in DB: %v", userEmail, err)
			c.JSON(http.StatusUnauthorized, gin.H{"error": "User record not found"})
			c.Abort()
			return
		}

		// 4. Set Context for Handlers to use
		c.Set("userEmail", userEmail)
		c.Set("userID", userID) // The UUID (needed for voting)
		c.Set("orgID", orgID)   // The UUID (needed for filtering data)
		c.Set("userRole", role)

		c.Next()
	}
}
