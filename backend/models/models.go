package models

type MemberResponse struct {
	ID    string `json:"id"`
	Name  string `json:"name"` // Added Name
	Email string `json:"email"`
	Role  string `json:"role"`
}

type User struct {
	ID           string
	Name         string
	Email        string
	PasswordHash string
	Role         string
	OrgID        string
}
