package models

type CreateOrganizationRequest struct {
	OrgName      string `json:"orgName"`
	OrgID        string `json:"orgId"`
	CreatorName  string `json:"creatorName"` // Added
	CreatorEmail string `json:"creatorEmail"`
	Password     string `json:"password"` // Added
}

type LoginRequest struct {
	OrgID    string `json:"orgId"`
	Email    string `json:"email"`
	Password string `json:"password"` // Added
}

type Member struct {
	Name  string `json:"name"` // Added
	Email string `json:"email"`
	Role  string `json:"role"`
}

type InviteMemberRequest struct {
	Name  string `json:"name"` // Added
	Email string `json:"email"`
	Role  string `json:"role"`
}
