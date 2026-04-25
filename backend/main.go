package main

import (
	"log"
	"vault-chain/backend/database"
	"vault-chain/backend/fabric"
	"vault-chain/backend/handlers"
	"vault-chain/backend/middleware"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
	"github.com/joho/godotenv"
)

func main() {
	// Load .env file
	err := godotenv.Load()
	if err != nil {
		log.Println("Warning: .env file not found")
	}

	// Initialize Database
	database.InitDB()
	log.Println("Database initialized.")

	// Initialize Fabric Gateway
	err = fabric.InitFabric()
	if err != nil {
		log.Fatalf("Failed to initialize Fabric gateway: %v", err)
	}
	log.Println("Fabric gateway initialized.")

	// Set up Gin router
	r := gin.Default()

	// Configure CORS
	config := cors.DefaultConfig()
	config.AllowOrigins = []string{"http://localhost:3000", "http://127.0.0.1:3000", "https://anderson-altered-east-inputs.trycloudflare.com "}
	config.AllowMethods = []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"}
	config.AllowHeaders = []string{"Origin", "Content-Type", "Authorization", "User-Email"}
	r.Use(cors.New(config))

	// API Routes
	api := r.Group("/api/v1")

	// --- PUBLIC ROUTES (No Auth Required) ---
	api.POST("/auth/login", handlers.LoginHandler)
	api.POST("/auth/register", handlers.RegisterHandler)
	api.POST("/organization", handlers.CreateOrganizationHandler)

	// --- PROTECTED ROUTES (Auth Required) ---
	protected := api.Group("/")
	protected.Use(middleware.SimpleAuthMiddleware())
	{
		// Member routes
		protected.GET("/members", handlers.GetMembersHandler)
		protected.POST("/members/invite", handlers.InviteMemberHandler)
		protected.GET("/members/proposals", handlers.GetMemberProposalsHandler)
		protected.POST("/members/proposals/:id/approve", handlers.ApproveMemberHandler)

		// Document routes
		protected.GET("/documents/history", handlers.GetDocumentHistoryHandler)
		protected.GET("/documents", handlers.GetAllDocumentsHandler)
		protected.POST("/documents/propose", handlers.ProposeDocumentHandler)
		protected.GET("/documents/:id/content", handlers.GetDocumentContentHandler)
		protected.POST("/documents/:id/approve", handlers.ApproveDocumentHandler)
		protected.GET("/documents/:id", handlers.GetDocumentByIDHandler)
		protected.GET("/documents/:id/history", handlers.GetDocumentHistoryHandler)
		protected.POST("/documents/verify", handlers.VerifyDocumentHandler)
	}

	// Start the server
	log.Println("Starting API server on :8080...")
	if err := r.Run(":8080"); err != nil {
		log.Fatalf("Failed to start server: %v", err)
	}
}
