"use client";

import React from "react";
import { Separator } from "@/components/ui/separator";
import { useState, useRef, useEffect, useCallback } from "react";
import {
    Upload,
    FileText,
    Shield,
    Clock,
    Hash,
    CheckCircle,
    AlertCircle,
    UserIcon,
    LogOut,
    Bell,
    Users,
    ChevronDown,
    ChevronRight,
    Building2,
    Plus,
    Eye,
    Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { calculateSHA256 } from "@/lib/crypto";
import { PassThrough } from "stream";

const API_BASE_URL = "/api/v1";

interface Organization {
    id: string;
    name: string;
    members: Member[];
}

interface Member {
    id: string;
    email: string;
    name: string;
    role: "Admin" | "Member" | "Auditor";
    status: "Active" | "Pending" | "Approval Required" | "pending" | "active";
    certificateId?: string;
    publicAddress?: string;
}

interface Document {
    id: string;
    name: string;
    size: number;
    uploadDate: string;
    hash: string;
    status: "verified" | "pending" | "failed" | "rejected" | "disputed";
    type: string;
    workspace: string;
    uploadedBy: string;
    approvals: { userId: string; approved: boolean; timestamp?: string }[];
    requiredApprovals: number;
    version: number;
    parentId?: string;
    historyChain?: Document[];
}

interface MemberProposal {
    id: string;
    email: string;
    name: string;
    role: "Admin" | "Member" | "Auditor";
    requestedBy: string;
    timestamp: string;
    approvals: {
        userId: string;
        approved: boolean | null;
        timestamp?: string;
    }[];
    requiredApprovals: number;
    status: "pending" | "approved" | "rejected" | "expired";
    expiresAt: string;
    workspaceAccess?: string[];
}

// Helper to map backend data to Frontend interface
const mapBackendToFrontendDoc = (doc: any): Document => {
    const approvalList = doc.approvals || [];
    return {
        id: doc.id || doc.ID,
        name: doc.name || doc.Name,
        size: 0,
        uploadDate: doc.uploadDate || doc.UploadTimestamp,
        hash: doc.hash || doc.Hash,
        // UPDATE THIS LINE to include "rejected"
        status: (doc.status || doc.Status || "pending").toLowerCase() as
            | "verified"
            | "pending"
            | "failed"
            | "rejected",
        type: (doc.name || doc.Name).split(".").pop() || "file",
        workspace: doc.workspace || doc.Workspace,
        uploadedBy: doc.uploadedBy || doc.Owner,
        approvals: approvalList,
        requiredApprovals: doc.requiredApprovals || doc.RequiredApprovers || 1,
        version: doc.version || 1,
        parentId: doc.parentId || doc.parent_id || null,
    };
};

export default function Dashboard() {
    // Authentication state
    const [isLoggedIn, setIsLoggedIn] = useState(false);
    const [currentUser, setCurrentUser] = useState<Member | null>(null);
    const [currentOrg, setCurrentOrg] = useState<Organization | null>(null);
    const [joinOrgOpen, setJoinOrgOpen] = useState(false);
    const [joinForm, setJoinForm] = useState({
        name: "",
        email: "",
        password: "",
        orgId: "",
    });

    // UI state
    const [activeTab, setActiveTab] = useState("dashboard");
    const [activeWorkspace, setActiveWorkspace] = useState("all");
    const [dragActive, setDragActive] = useState(false);
    const [showAdvancedVerification, setShowAdvancedVerification] =
        useState(false);
    const [loading, setLoading] = useState(false);

    // Dialog states
    const [createOrgOpen, setCreateOrgOpen] = useState(false);
    const [inviteMemberOpen, setInviteMemberOpen] = useState(false);
    const [approvalsOpen, setApprovalsOpen] = useState(false);
    const [docApprovalsOpen, setDocApprovalsOpen] = useState(false);
    // Fix for noUndeclaredVariables: lint/correctness/noUndeclaredVariables
    // const [loginOpen, setLoginOpen] = useState(false) // CHANGED: Removed unused loginOpen state
    //
    const [auditOpen, setAuditOpen] = useState(false);
    const [selectedAuditDoc, setSelectedAuditDoc] = useState<any>(null);
    const [auditTrail, setAuditTrail] = useState<any[]>([]);
    const [updateDocOpen, setUpdateDocOpen] = useState(false);
    const [docToUpdate, setDocToUpdate] = useState<Document | null>(null);

    // Form states
    const [loginForm, setLoginForm] = useState({
        orgId: "",
        email: "",
        password: "",
    });
    const [orgForm, setOrgForm] = useState({
        name: "",
        id: "",
        creatorName: "",
        creatorEmail: "",
        password: "",
    });
    const [inviteForm, setInviteForm] = useState({
        email: "",
        name: "",
        role: "Member" as "Admin" | "Member" | "Auditor",
        password: "",
    });

    const [externalLoginForm, setExternalLoginForm] = useState({
        orgId: "",
        name: "", // As requested
        role: "Auditor", // As requested
        email: "", // We still need unique ID (email) to find them in DB
        password: "",
    });

    const [verifyHash, setVerifyHash] = useState("");

    const [externalLoginOpen, setExternalLoginOpen] = useState(false);
    const [inviteExternalOpen, setInviteExternalOpen] = useState(false);
    const [viewingHistoryContent, setViewingHistoryContent] = useState<
        string | null
    >(null);

    // Data
    const [documents, setDocuments] = useState<Document[]>([]);
    const [members, setMembers] = useState<Member[]>([]);
    const [memberProposals, setMemberProposals] = useState<MemberProposal[]>(
        [],
    );
    const [verificationResult, setVerificationResult] = useState<{
        status: "verified" | "tampered" | "not_found" | null;
        details?: string;
        hash?: string;
    }>({ status: null });

    const [viewingDoc, setViewingDoc] = useState<{
        url: string;
        name: string;
    } | null>(null);

    const [expandedDocs, setExpandedDocs] = useState<Record<string, boolean>>(
        {},
    );

    const toggleDocExpansion = (docId: string) => {
        setExpandedDocs((prev) => ({
            ...prev,
            [docId]: !prev[docId],
        }));
    };

    // Helper to group documents into chains (Latest -> Oldest)
    const getGroupedDocuments = (allDocs: Document[]) => {
        const docMap = new Map(allDocs.map((d) => [d.id, d]));

        // The "Latest" document is one that is NOT a parent_id of any other document
        const parentIds = new Set(
            allDocs.map((d) => d.parentId).filter(Boolean),
        );
        const latestDocs = allDocs.filter((d) => !parentIds.has(d.id));

        return latestDocs.map((root) => {
            const history: Document[] = [];
            let current = root;

            // Traverse backwards using parentId
            while (current.parentId && docMap.has(current.parentId)) {
                const parent = docMap.get(current.parentId)!;
                history.push(parent);
                current = parent;
            }

            return {
                ...root,
                historyChain: history,
            };
        });
    };

    const fileInputRef = useRef<HTMLInputElement>(null);

    const workspaces = [
        { id: "all", name: "All Documents", count: documents.length },
        {
            id: "patents",
            name: "Patents",
            count: documents.filter((f) => f.workspace === "patents").length,
        },
        {
            id: "financial",
            name: "Financial",
            count: documents.filter((f) => f.workspace === "financial").length,
        },
        {
            id: "legal",
            name: "Legal Documents",
            count: documents.filter((f) => f.workspace === "legal").length,
        },
        {
            id: "others",
            name: "Others",
            // Count anything that is 'others' OR 'general' (legacy) OR undefined
            count: documents.filter(
                (f) => !["patents", "financial", "legal"].includes(f.workspace),
            ).length,
        },
    ];

    // API Functions
    const apiCall = useCallback(
        async (endpoint: string, options: RequestInit = {}) => {
            const token = localStorage.getItem("token");
            const headers: HeadersInit = {
                "Content-Type": "application/json",
                ...options.headers,
            };

            if (token) {
                // FIX: Use standard Authorization header with Bearer scheme
                // This matches what the backend middleware expects
                headers["Authorization"] = `Bearer ${token}`;
            }

            try {
                const response = await fetch(`${API_BASE_URL}${endpoint}`, {
                    ...options,
                    headers,
                });

                // Auto-Logout on 401 (Unauthorized)
                if (response.status === 401) {
                    console.warn(
                        "Session expired or unauthorized. Logging out...",
                    );
                    localStorage.removeItem("token");
                    localStorage.removeItem("user");
                    setIsLoggedIn(false);
                    setCurrentUser(null);
                    return null;
                }

                if (!response.ok) {
                    throw new Error(`HTTP error! status: ${response.status}`);
                }

                return await response.json();
            } catch (error) {
                console.error("API call failed:", error);
                // Don't show toast for 401s as we handle them above
                if (
                    (error as Error).message &&
                    !(error as Error).message.includes("401")
                ) {
                    toast.error("An API error occurred. Please try again.");
                }
                throw error;
            }
        },
        [],
    );

    // Load data functions
    const loadMembers = useCallback(async () => {
        try {
            const response = await apiCall("/members");
            setMembers(response.members || []);
        } catch (error) {
            console.error("Failed to load members:", error);
        }
    }, [apiCall]);

    const loadMemberProposals = useCallback(async () => {
        try {
            const response = await apiCall("/members/proposals");
            setMemberProposals(response.proposals || []);
        } catch (error) {
            console.error("Failed to load member proposals:", error);
        }
    }, [apiCall]);

    const loadDocuments = useCallback(async () => {
        try {
            // Call the NEW endpoint that fetches everything
            const data = await apiCall("/documents");

            if (Array.isArray(data)) {
                const mappedDocuments = data.map(mapBackendToFrontendDoc);
                setDocuments(mappedDocuments);
            } else {
                setDocuments([]);
            }
        } catch (error) {
            console.error("Failed to load documents", error);
        }
    }, [apiCall]);

    // Load data on login
    useEffect(() => {
        // Check if user is already logged in
        const token = localStorage.getItem("token");
        const userStr = localStorage.getItem("user");

        if (token && userStr) {
            try {
                const user = JSON.parse(userStr);
                setCurrentUser(user);
                setIsLoggedIn(true);
            } catch (error) {
                console.error("Failed to restore session:", error);
                localStorage.removeItem("token");
                localStorage.removeItem("user");
            }
        }
    }, []);

    useEffect(() => {
        if (isLoggedIn) {
            loadDocuments();
            loadMembers();
            loadMemberProposals();
        }
    }, [isLoggedIn, loadDocuments, loadMembers, loadMemberProposals]);

    // 2. Auto-Refresh Interval (Refreshes ALL data every 5 seconds)
    useEffect(() => {
        if (!isLoggedIn) return;

        const intervalId = setInterval(() => {
            loadDocuments(); // Refresh Documents
            loadMemberProposals(); // Refresh Member Requests (FIXED)
            loadMembers(); // Refresh Member List
        }, 5000);

        return () => clearInterval(intervalId);
    }, [isLoggedIn, loadDocuments, loadMemberProposals, loadMembers]);

    // const loadDocumentStatus = async (docId: string) => {
    //   try {
    //     const response = await apiCall(`/documents/${docId}`)
    //     return response
    //   } catch (error) {
    //     console.error("Failed to load document status:", error)
    //     return null
    //   }
    // }

    // Auto-generate org ID from name
    const generateOrgId = (name: string) => {
        return name
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "-")
            .replace(/-+/g, "-")
            .replace(/^-|-$/g, "");
    };

    // Handle login
    const handleLogin = async () => {
        if (!loginForm.email) {
            toast.error("Please enter your email");
            return;
        }

        setLoading(true);
        try {
            console.log("=== LOGIN DEBUG ===");
            console.log("1. Logging in with email:", loginForm.email);

            const response = await fetch(`${API_BASE_URL}/auth/login`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    email: loginForm.email,
                    password: loginForm.password,
                    orgId: loginForm.orgId, // Send the actual email from the form
                }),
            });

            if (!response.ok) {
                throw new Error(`Login failed: ${response.status}`);
            }

            const data = await response.json();
            console.log("2. Login response:", data);
            console.log("3. Access token (should be email):", data.accessToken);

            // Store the email as the token
            localStorage.setItem("token", data.accessToken);
            localStorage.setItem("user", JSON.stringify(data.user));

            console.log("4. Stored in localStorage - token:", data.accessToken);
            console.log("5. Stored in localStorage - user:", data.user);

            setCurrentUser(data.user);
            setIsLoggedIn(true);
            setLoginForm({ orgId: "", email: "", password: "" });

            toast.success(`Welcome, ${data.user.name}!`);
            console.log("=== LOGIN SUCCESS ===");
        } catch (error) {
            console.error("Login failed:", error);
            toast.error("Login failed. Please try again.");
        } finally {
            setLoading(false);
        }
    };

    // Handle organization creation
    // Handle organization creation
    const handleCreateOrg = async () => {
        // Validate all fields
        if (
            !orgForm.name ||
            !orgForm.id ||
            !orgForm.creatorEmail ||
            !orgForm.password ||
            !orgForm.creatorName
        ) {
            toast.error(
                "Please fill in all fields (Name, ID, Email, Your Name, Password).",
            );
            return;
        }

        setLoading(true);
        try {
            const response = await apiCall("/organization", {
                method: "POST",
                body: JSON.stringify({
                    orgName: orgForm.name,
                    orgId: orgForm.id,
                    creatorName: orgForm.creatorName, // Send Name
                    creatorEmail: orgForm.creatorEmail,
                    password: orgForm.password, // Send Password
                }),
            });

            // Check if response exists and has orgId
            if (response && response.orgId) {
                setCreateOrgOpen(false);
                // Reset form
                setOrgForm({
                    name: "",
                    id: "",
                    creatorEmail: "",
                    creatorName: "",
                    password: "",
                });
                toast.success(
                    "Organization created successfully! Please login.",
                );
            }
        } catch (error) {
            console.error("Organization creation failed:", error);
            toast.error("Failed to create organization. Please try again.");
        } finally {
            setLoading(false);
        }
    };

    // Handle member invitation (for existing org)
    // Handle member invitation (for existing org)
    const handleInviteMemberToOrg = async () => {
        // FIX: Check for password too
        if (!inviteForm.email || !inviteForm.name || !inviteForm.password) {
            toast.error("Please fill in all fields");
            return;
        }

        setLoading(true);
        try {
            const response = await apiCall("/members/invite", {
                method: "POST",
                body: JSON.stringify({
                    email: inviteForm.email,
                    name: inviteForm.name,
                    role: inviteForm.role,
                    password: inviteForm.password, // FIX: Send password
                }),
            });

            if (response.success) {
                setInviteMemberOpen(false);
                // FIX: Include password in reset object to fix TypeScript error
                setInviteForm({
                    email: "",
                    name: "",
                    role: "Member",
                    password: "",
                });
                loadMemberProposals();
                toast.success("Member invitation sent successfully!");
            }
        } catch (error) {
            console.error("Failed to invite member:", error);
            toast.error("Failed to invite member. Please try again.");
        } finally {
            setLoading(false);
        }
    };

    // Handle member approval
    const handleMemberApproval = async (
        proposalId: string,
        approved: boolean,
    ) => {
        setLoading(true);
        try {
            const response = await apiCall(
                `/members/proposals/${proposalId}/approve`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        approved,
                    }),
                },
            );

            if (response.success) {
                loadMemberProposals(); // Refresh proposals
                loadMembers(); // Refresh members
                toast.success(response.message);
            }
        } catch (error) {
            console.error("Failed to approve member:", error);
            toast.error("Failed to process approval. Please try again.");
        } finally {
            setLoading(false);
        }
    };

    const handleJoinOrg = async () => {
        try {
            const response = await fetch(`${API_BASE_URL}/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(joinForm),
            });

            if (response.ok) {
                toast.success("Request sent! Ask an admin to approve you.");
                setJoinOrgOpen(false);
            } else {
                const err = await response.json();
                toast.error(err.error || "Registration failed");
            }
        } catch (e) {
            toast.error("Network error");
        }
    };

    // Handle document upload
    const handleFiles = async (files: FileList) => {
        const file = files[0];
        if (!file) return;

        setLoading(true);
        try {
            const formData = new FormData();
            formData.append("file", file);

            // FIX: Send "others" instead of "general" to match your sidebar categories
            formData.append(
                "workspace",
                activeWorkspace === "all" || activeWorkspace === ""
                    ? "others"
                    : activeWorkspace,
            );

            const token = localStorage.getItem("token");

            const response = await fetch(`${API_BASE_URL}/documents/propose`, {
                method: "POST",
                body: formData,
                headers: {
                    // FIX: Use standard Authorization header for the token
                    ...(token && { Authorization: `Bearer ${token}` }),
                },
            });

            if (response.ok) {
                await response.json();
                toast.success(
                    "Document uploaded successfully and sent for approval!",
                );
                setTimeout(() => {
                    // FIX: Call loadDocuments() (the new name) instead of loadPendingDocuments()
                    loadDocuments();
                }, 1000);
            } else {
                throw new Error("Upload failed");
            }
        } catch (error) {
            console.error("Failed to upload document:", error);
            toast.error("Failed to upload document. Please try again.");
        } finally {
            setLoading(false);
        }
    };

    const handleDocumentApproval = async (docId: string, approved: boolean) => {
        setLoading(true);
        try {
            const response = await apiCall(`/documents/${docId}/approve`, {
                method: "POST",
                body: JSON.stringify({
                    approved,
                }),
            });

            // Assuming the backend returns the updated document or a success message
            if (response) {
                toast.success(
                    `Document ${approved ? "approved" : "rejected"} successfully!`,
                );
                loadDocuments(); // Refresh document status
            }
        } catch (error) {
            console.error("Failed to approve document:", error);
            toast.error(
                "Failed to process document approval. Please try again.",
            );
        } finally {
            setLoading(false);
        }
    };

    const handleViewFile = (doc: Document) => {
        const token = localStorage.getItem("token");
        // FIX: Append the token as a query parameter so the iframe can authenticate
        setViewingDoc({
            url: `${API_BASE_URL}/documents/${doc.id}/content?token=${token}`,
            name: doc.name,
        });
    };

    // Handle file operations
    const handleDrag = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "dragenter" || e.type === "dragover") {
            setDragActive(true);
        } else if (e.type === "dragleave") {
            setDragActive(false);
        }
    };

    const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
        setDragActive(false);
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            handleFiles(e.dataTransfer.files);
        }
    };

    const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files) {
            handleFiles(e.target.files);
        }
    };

    const handleUploadClick = () => {
        fileInputRef.current?.click();
    };

    const formatFileSize = (bytes: number) => {
        if (bytes === 0) return "0 Bytes";
        const k = 1024;
        const sizes = ["Bytes", "KB", "MB", "GB"];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return (
            Number.parseFloat((bytes / Math.pow(k, i)).toFixed(2)) +
            " " +
            sizes[i]
        );
    };

    const formatDate = (dateString: string) => {
        return new Date(dateString).toLocaleDateString("en-US", {
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        });
    };

    const getFilteredFiles = () => {
        let filtered = documents;

        if (activeWorkspace !== "all") {
            if (activeWorkspace === "others") {
                filtered = documents.filter(
                    (f) =>
                        !["patents", "financial", "legal"].includes(
                            f.workspace,
                        ),
                );
            } else {
                filtered = documents.filter(
                    (file) => file.workspace === activeWorkspace,
                );
            }
        }
        return getGroupedDocuments(filtered);
    };

    const getApprovalStatus = (file: Document) => {
        const approvedCount = file.approvals.filter((a) => a.approved).length;
        return `${approvedCount} of ${file.requiredApprovals} approved`;
    };

    const handleLogout = () => {
        localStorage.removeItem("token");
        localStorage.removeItem("user");
        setIsLoggedIn(false);
        setCurrentUser(null);
        setCurrentOrg(null);
        setActiveTab("dashboard");
        setActiveWorkspace("all");
        setDocuments([]);
        setMembers([]);
        setMemberProposals([]);
        toast.info("Logged out successfully");
    };

    const handleFileVerification = async (file: File) => {
        // 1. Calculate the Hash locally
        const arrayBuffer = await file.arrayBuffer();
        const hashBuffer = await crypto.subtle.digest("SHA-256", arrayBuffer);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        const hashHex = hashArray
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");

        // 2. Ask the Backend to verify this hash against the Ledger
        setLoading(true);
        try {
            const response = await apiCall("/documents/verify", {
                method: "POST",
                body: JSON.stringify({ hash: hashHex }),
            });

            if (response) {
                // Map the backend response to the UI state
                setVerificationResult({
                    status:
                        response.status === "verified"
                            ? "verified"
                            : response.status === "unverified"
                              ? "tampered"
                              : "not_found",
                    details: response.message,
                    hash: hashHex,
                });

                if (response.status === "verified") {
                    toast.success("Document verified successfully!");
                } else if (response.status === "unverified") {
                    toast.warning("Document found but NOT verified.");
                } else {
                    toast.error("Document not found in ledger.");
                }
            }
        } catch (error) {
            console.error("Verification failed:", error);
            toast.error("Verification request failed.");
        } finally {
            setLoading(false);
        }
    };

    const handleViewAudit = async (doc: Document) => {
        setSelectedAuditDoc(doc);
        setAuditOpen(true);
        setAuditTrail([]); // Clear previous data

        try {
            const history = await apiCall(`/documents/${doc.id}/history`);
            if (Array.isArray(history)) {
                setAuditTrail(history);
            }
        } catch (error) {
            console.error("Failed to load audit trail", error);
            toast.error("Could not fetch blockchain history.");
        }
    };

    const getPendingMemberApprovals = () => {
        if (!currentUser) return [];
        return memberProposals.filter(
            (proposal) =>
                proposal.status === "pending" &&
                // FIX: Add ( || [] ) to handle nulls safely
                !(proposal.approvals || []).some(
                    (a) => a.userId === currentUser.id,
                ),
        );
    };

    // FIX: Same logic for Documents
    // FIX: Show approval buttons if document is pending AND I haven't voted yet
    const getPendingDocumentApprovals = () => {
        if (!currentUser) return [];
        return documents.filter((doc) => {
            if (doc.status !== "pending") return false;

            // FIX: Add ( || [] ) here too for safety
            const hasVoted = (doc.approvals || []).some(
                (a) => a.userId === currentUser.email && a.approved,
            );

            return !hasVoted;
        });
    };

    // New function to fetch the full ledger history
    const loadGlobalHistory = useCallback(async () => {
        try {
            const data = await apiCall("/documents/history"); // Calls the updated backend handler
            if (Array.isArray(data)) {
                setAuditTrail(data);
            }
        } catch (error) {
            console.error("Failed to load history", error);
        }
    }, [apiCall]);

    // Trigger load when History tab is active
    useEffect(() => {
        if (activeTab === "history") {
            loadGlobalHistory();
        }
    }, [activeTab, loadGlobalHistory]);

    // If not logged in, show login/registration screen
    if (!isLoggedIn) {
        return (
            <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
                <Card className="w-full max-w-md">
                    <CardHeader className="text-center">
                        <div className="flex items-center justify-center mb-4">
                            <Shield className="h-12 w-12 text-blue-600" />
                        </div>
                        <CardTitle className="text-2xl">VaultChain</CardTitle>
                        <CardDescription>
                            Secure blockchain document storage
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-3">
                            <div className="space-y-2">
                                <Label htmlFor="orgId">Organization ID</Label>
                                <Input
                                    id="orgId"
                                    placeholder="e.g., acme-inc"
                                    value={loginForm.orgId}
                                    onChange={(e) =>
                                        setLoginForm((prev) => ({
                                            ...prev,
                                            orgId: e.target.value,
                                        }))
                                    }
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="email">Your Email</Label>
                                <Input
                                    id="email"
                                    type="email"
                                    placeholder="your.email@company.com"
                                    value={loginForm.email}
                                    onChange={(e) =>
                                        setLoginForm((prev) => ({
                                            ...prev,
                                            email: e.target.value,
                                        }))
                                    }
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="password">Password</Label>
                                <Input
                                    id="password"
                                    type="password"
                                    placeholder="••••••••"
                                    value={loginForm.password}
                                    onChange={(e) =>
                                        setLoginForm((prev) => ({
                                            ...prev,
                                            password: e.target.value,
                                        }))
                                    }
                                />
                            </div>
                        </div>

                        <Button
                            onClick={handleLogin}
                            className="w-full"
                            disabled={loading}
                        >
                            {loading ? (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            ) : (
                                <UserIcon className="mr-2 h-4 w-4" />
                            )}
                            {loading ? "Logging in..." : "Login"}
                        </Button>

                        <div className="text-center flex flex-wrap justify-center gap-2 text-sm">
                            <Button
                                variant="link"
                                onClick={() => setCreateOrgOpen(true)}
                                className="p-0 h-auto"
                            >
                                Create a New Organization
                            </Button>
                            <span className="text-gray-300">|</span>
                            <Button
                                variant="link"
                                onClick={() => setJoinOrgOpen(true)}
                                className="p-0 h-auto"
                            >
                                Join an Organization
                            </Button>
                            <span className="text-gray-300">|</span>
                        </div>
                    </CardContent>
                </Card>

                {/* Create Organization Dialog */}
                <Dialog open={createOrgOpen} onOpenChange={setCreateOrgOpen}>
                    <DialogContent className="sm:max-w-[500px]">
                        <DialogHeader>
                            <DialogTitle>Create Your Organization</DialogTitle>
                            <DialogDescription>
                                Set up your organization's blockchain vault and
                                admin account.
                            </DialogDescription>
                        </DialogHeader>

                        <div className="space-y-4">
                            {/* Organization Details */}
                            <div className="space-y-2">
                                <Label htmlFor="orgName">
                                    Organization Name
                                </Label>
                                <Input
                                    id="orgName"
                                    placeholder="e.g., Acme Innovations Inc."
                                    value={orgForm.name}
                                    onChange={(e) => {
                                        const name = e.target.value;
                                        setOrgForm((prev) => ({
                                            ...prev,
                                            name,
                                            id: generateOrgId(name),
                                        }));
                                    }}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="orgId">Organization ID</Label>
                                <Input
                                    id="orgId"
                                    placeholder="acme-innovations-inc"
                                    value={orgForm.id}
                                    onChange={(e) =>
                                        setOrgForm((prev) => ({
                                            ...prev,
                                            id: e.target.value,
                                        }))
                                    }
                                />
                                <p className="text-xs text-muted-foreground">
                                    This will be used for login. Make it
                                    memorable and unique.
                                </p>
                            </div>

                            <Separator />

                            {/* Admin Account Details */}
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label htmlFor="creatorName">
                                        Admin Name
                                    </Label>
                                    <Input
                                        id="creatorName"
                                        placeholder="Your Name"
                                        value={orgForm.creatorName}
                                        onChange={(e) =>
                                            setOrgForm((prev) => ({
                                                ...prev,
                                                creatorName: e.target.value,
                                            }))
                                        }
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="creatorEmail">
                                        Admin Email
                                    </Label>
                                    <Input
                                        id="creatorEmail"
                                        type="email"
                                        placeholder="admin@company.com"
                                        value={orgForm.creatorEmail}
                                        onChange={(e) =>
                                            setOrgForm((prev) => ({
                                                ...prev,
                                                creatorEmail: e.target.value,
                                            }))
                                        }
                                    />
                                </div>
                            </div>

                            {/* NEW PASSWORD FIELD */}
                            <div className="space-y-2">
                                <Label htmlFor="orgPassword">
                                    Admin Password
                                </Label>
                                <Input
                                    id="orgPassword"
                                    type="password"
                                    placeholder="Set a strong password"
                                    value={orgForm.password}
                                    onChange={(e) =>
                                        setOrgForm((prev) => ({
                                            ...prev,
                                            password: e.target.value,
                                        }))
                                    }
                                />
                                <p className="text-xs text-muted-foreground">
                                    You will use this password to log in as the
                                    organization admin.
                                </p>
                            </div>

                            <div className="flex justify-end space-x-2 pt-2">
                                <Button
                                    variant="outline"
                                    onClick={() => setCreateOrgOpen(false)}
                                >
                                    Cancel
                                </Button>
                                <Button
                                    onClick={handleCreateOrg}
                                    disabled={loading}
                                >
                                    {loading ? (
                                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    ) : null}
                                    {loading
                                        ? "Creating..."
                                        : "Create Organization"}
                                </Button>
                            </div>
                        </div>
                    </DialogContent>
                </Dialog>

                {/* Join Org Dialog */}
                <Dialog open={joinOrgOpen} onOpenChange={setJoinOrgOpen}>
                    <DialogContent className="sm:max-w-[500px]">
                        <DialogHeader>
                            <DialogTitle>Join an Organization</DialogTitle>
                            <DialogDescription>
                                Request access to an existing organization. An
                                admin must approve your request.
                            </DialogDescription>
                        </DialogHeader>

                        <div className="space-y-4">
                            <div className="space-y-2">
                                <Label htmlFor="join-name">Full Name</Label>
                                <Input
                                    id="join-name"
                                    placeholder="John Doe"
                                    value={joinForm.name}
                                    onChange={(e) =>
                                        setJoinForm((prev) => ({
                                            ...prev,
                                            name: e.target.value,
                                        }))
                                    }
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="join-email">
                                    Email Address
                                </Label>
                                <Input
                                    id="join-email"
                                    type="email"
                                    placeholder="your.email@company.com"
                                    value={joinForm.email}
                                    onChange={(e) =>
                                        setJoinForm((prev) => ({
                                            ...prev,
                                            email: e.target.value,
                                        }))
                                    }
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="join-password">
                                    Set Password
                                </Label>
                                <Input
                                    id="join-password"
                                    type="password"
                                    placeholder="Create your password"
                                    value={joinForm.password}
                                    onChange={(e) =>
                                        setJoinForm((prev) => ({
                                            ...prev,
                                            password: e.target.value,
                                        }))
                                    }
                                />
                                <p className="text-xs text-muted-foreground">
                                    You will use this password to log in once
                                    approved.
                                </p>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="join-org-id">
                                    Organization ID
                                </Label>
                                <Input
                                    id="join-org-id"
                                    placeholder="e.g., acme-innovations-inc"
                                    value={joinForm.orgId}
                                    onChange={(e) =>
                                        setJoinForm((prev) => ({
                                            ...prev,
                                            orgId: e.target.value,
                                        }))
                                    }
                                />
                                <p className="text-xs text-muted-foreground">
                                    Ask your administrator for the Organization
                                    ID.
                                </p>
                            </div>

                            <div className="flex justify-end space-x-2 pt-2">
                                <Button
                                    variant="outline"
                                    onClick={() => setJoinOrgOpen(false)}
                                >
                                    Cancel
                                </Button>
                                <Button
                                    onClick={handleJoinOrg}
                                    disabled={loading}
                                >
                                    {loading ? (
                                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    ) : (
                                        "Submit Request"
                                    )}
                                </Button>
                            </div>
                        </div>
                    </DialogContent>
                </Dialog>

                {/* External Access Dialog */}
                <Dialog
                    open={externalLoginOpen}
                    onOpenChange={setExternalLoginOpen}
                >
                    <DialogContent className="sm:max-w-[425px]">
                        <DialogHeader>
                            <DialogTitle>External Auditor Access</DialogTitle>
                            <DialogDescription>
                                Secure login for external regulators and
                                auditors.
                            </DialogDescription>
                        </DialogHeader>
                        <div className="space-y-4 py-4">
                            <div className="space-y-2">
                                <Label>Organization ID</Label>
                                <Input
                                    placeholder="e.g. acme-inc"
                                    value={externalLoginForm.orgId}
                                    onChange={(e) =>
                                        setExternalLoginForm((prev) => ({
                                            ...prev,
                                            orgId: e.target.value,
                                        }))
                                    }
                                />
                            </div>
                            <div className="space-y-2">
                                <Label>Name</Label>
                                <Input
                                    placeholder="Your Name"
                                    value={externalLoginForm.name}
                                    onChange={(e) =>
                                        setExternalLoginForm((prev) => ({
                                            ...prev,
                                            name: e.target.value,
                                        }))
                                    }
                                />
                            </div>
                            <div className="space-y-2">
                                <Label>Email (ID)</Label>
                                <Input
                                    placeholder="auditor@regulator.com"
                                    value={externalLoginForm.email}
                                    onChange={(e) =>
                                        setExternalLoginForm((prev) => ({
                                            ...prev,
                                            email: e.target.value,
                                        }))
                                    }
                                />
                            </div>
                            <div className="space-y-2">
                                <Label>Role</Label>
                                <Input
                                    value="Auditor"
                                    disabled
                                    className="bg-gray-100"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label>Access Key (Password)</Label>
                                <Input
                                    type="password"
                                    value={externalLoginForm.password}
                                    onChange={(e) =>
                                        setExternalLoginForm((prev) => ({
                                            ...prev,
                                            password: e.target.value,
                                        }))
                                    }
                                />
                            </div>
                            <Button
                                className="w-full bg-purple-600 hover:bg-purple-700"
                                onClick={async () => {
                                    setLoading(true);
                                    try {
                                        // Direct Login Call for External User
                                        const response = await fetch(
                                            `${API_BASE_URL}/auth/login`,
                                            {
                                                method: "POST",
                                                headers: {
                                                    "Content-Type":
                                                        "application/json",
                                                },
                                                body: JSON.stringify({
                                                    email: externalLoginForm.email,
                                                    password:
                                                        externalLoginForm.password,
                                                    orgId: externalLoginForm.orgId,
                                                }),
                                            },
                                        );

                                        if (!response.ok)
                                            throw new Error("Login failed");
                                        const data = await response.json();

                                        localStorage.setItem(
                                            "token",
                                            data.accessToken,
                                        );
                                        localStorage.setItem(
                                            "user",
                                            JSON.stringify(data.user),
                                        );
                                        setCurrentUser(data.user);
                                        setIsLoggedIn(true);

                                        toast.success(
                                            `Welcome External Auditor: ${data.user.name}`,
                                        );

                                        // Force navigation to History for Auditors
                                        if (data.user.role === "Auditor") {
                                            setActiveTab("history");
                                        }

                                        setExternalLoginOpen(false);
                                    } catch (error) {
                                        console.error(error);
                                        toast.error(
                                            "External Access Failed. Check credentials.",
                                        );
                                    } finally {
                                        setLoading(false);
                                    }
                                }}
                            >
                                Access Secure Vault
                            </Button>
                        </div>
                    </DialogContent>
                </Dialog>
            </div>
        );
    }

    // Main application interface
    return (
        <div className="min-h-screen bg-gray-50">
            {/* Navigation */}
            <nav className="bg-white border-b border-gray-200">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="flex justify-between h-16">
                        <div className="flex items-center">
                            <div className="flex-shrink-0 flex items-center">
                                <Shield className="h-8 w-8 text-blue-600" />
                                <span className="ml-2 text-xl font-bold text-gray-900">
                                    VaultChain
                                </span>
                            </div>
                            <div className="hidden md:ml-10 md:flex md:space-x-8">
                                {/* RESTRICTED VIEW: Hide standard tabs if user is an Auditor */}
                                {currentUser?.role !== "Auditor" && (
                                    <>
                                        <button
                                            onClick={() =>
                                                setActiveTab("dashboard")
                                            }
                                            className={`px-1 pt-1 pb-4 text-sm font-medium border-b-2 ${
                                                activeTab === "dashboard"
                                                    ? "text-blue-600 border-blue-600"
                                                    : "text-gray-500 hover:text-gray-700 border-transparent"
                                            }`}
                                        >
                                            Dashboard
                                        </button>
                                        <button
                                            onClick={() =>
                                                setActiveTab("upload")
                                            }
                                            className={`px-1 pt-1 pb-4 text-sm font-medium border-b-2 ${
                                                activeTab === "upload"
                                                    ? "text-blue-600 border-blue-600"
                                                    : "text-gray-500 hover:text-gray-700 border-transparent"
                                            }`}
                                        >
                                            Upload
                                        </button>
                                        <button
                                            onClick={() =>
                                                setActiveTab("verify")
                                            }
                                            className={`px-1 pt-1 pb-4 text-sm font-medium border-b-2 ${
                                                activeTab === "verify"
                                                    ? "text-blue-600 border-blue-600"
                                                    : "text-gray-500 hover:text-gray-700 border-transparent"
                                            }`}
                                        >
                                            Verify
                                        </button>
                                    </>
                                )}

                                {/* History is always visible (and forced active for Auditors) */}
                                <button
                                    onClick={() => setActiveTab("history")}
                                    className={`px-1 pt-1 pb-4 text-sm font-medium border-b-2 ${
                                        activeTab === "history" ||
                                        currentUser?.role === "Auditor"
                                            ? "text-blue-600 border-blue-600"
                                            : "text-gray-500 hover:text-gray-700 border-transparent"
                                    }`}
                                >
                                    History
                                </button>

                                {/* Admin Only Tab */}
                                {currentUser?.role === "Admin" && (
                                    <button
                                        onClick={() =>
                                            setActiveTab("administration")
                                        }
                                        className={`px-1 pt-1 pb-4 text-sm font-medium border-b-2 ${
                                            activeTab === "administration"
                                                ? "text-blue-600 border-blue-600"
                                                : "text-gray-500 hover:text-gray-700 border-transparent"
                                        }`}
                                    >
                                        Administration
                                    </button>
                                )}
                            </div>
                        </div>
                        <div className="flex items-center space-x-4">
                            {/* Notification Bell */}
                            <Button
                                variant="ghost"
                                size="sm"
                                className="relative"
                                onClick={() => setApprovalsOpen(true)}
                            >
                                <Bell className="h-4 w-4" />
                                {getPendingMemberApprovals().length > 0 && (
                                    <span className="absolute -top-1 -right-1 h-3 w-3 bg-red-500 rounded-full text-xs text-white flex items-center justify-center">
                                        {getPendingMemberApprovals().length}
                                    </span>
                                )}
                            </Button>

                            <span className="text-sm text-gray-700">
                                Welcome, {currentUser?.name}
                            </span>
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={handleLogout}
                            >
                                <LogOut className="h-4 w-4 mr-2" />
                                Logout
                            </Button>
                        </div>
                    </div>
                </div>
            </nav>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
                <div className="mb-6">
                    <h1 className="text-2xl font-bold text-gray-900">
                        {currentOrg?.name}
                    </h1>
                    <p className="text-sm text-gray-500">
                        Organization Dashboard
                    </p>
                </div>

                <div className="flex space-x-8">
                    {/* Sidebar for workspaces - HIDE FOR AUDITORS */}
                    {currentUser?.role !== "Auditor" && (
                        <div className="w-64 space-y-4">
                            <Card>
                                <CardHeader>
                                    <CardTitle className="text-sm">
                                        Workspaces
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="space-y-1">
                                    {workspaces.map((workspace) => (
                                        <button
                                            key={workspace.id}
                                            onClick={() =>
                                                setActiveWorkspace(workspace.id)
                                            }
                                            className={`w-full text-left px-3 py-2 rounded-md text-sm transition-colors ${
                                                activeWorkspace === workspace.id
                                                    ? "bg-blue-100 text-blue-700"
                                                    : "hover:bg-gray-100"
                                            }`}
                                        >
                                            <div className="flex justify-between items-center">
                                                <span>{workspace.name}</span>
                                                <Badge
                                                    variant="secondary"
                                                    className="text-xs"
                                                >
                                                    {workspace.count}
                                                </Badge>
                                            </div>
                                        </button>
                                    ))}
                                </CardContent>
                            </Card>
                        </div>
                    )}

                    {/* Main content */}
                    <div className="flex-1 space-y-8">
                        {/* Dashboard Tab */}
                        {activeTab === "dashboard" && (
                            <div className="space-y-8">
                                {/* Stats Cards */}
                                <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                                    <Card>
                                        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                                            <CardTitle className="text-sm font-medium">
                                                Total Documents
                                            </CardTitle>
                                            <FileText className="h-4 w-4 text-muted-foreground" />
                                        </CardHeader>
                                        <CardContent>
                                            <div className="text-2xl font-bold">
                                                {getFilteredFiles().length}
                                            </div>
                                            <p className="text-xs text-muted-foreground">
                                                {activeWorkspace === "all"
                                                    ? "All workspaces"
                                                    : `In ${workspaces.find((w) => w.id === activeWorkspace)?.name}`}
                                            </p>
                                        </CardContent>
                                    </Card>

                                    <Card>
                                        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                                            <CardTitle className="text-sm font-medium">
                                                Verified Files
                                            </CardTitle>
                                            <CheckCircle className="h-4 w-4 text-muted-foreground" />
                                        </CardHeader>
                                        <CardContent>
                                            <div className="text-2xl font-bold">
                                                {
                                                    getFilteredFiles().filter(
                                                        (f) =>
                                                            f.status ===
                                                            "verified",
                                                    ).length
                                                }
                                            </div>
                                            <p className="text-xs text-muted-foreground">
                                                {getFilteredFiles().length > 0
                                                    ? Math.round(
                                                          (getFilteredFiles().filter(
                                                              (f) =>
                                                                  f.status ===
                                                                  "verified",
                                                          ).length /
                                                              getFilteredFiles()
                                                                  .length) *
                                                              100,
                                                      )
                                                    : 0}
                                                % verification rate
                                            </p>
                                        </CardContent>
                                    </Card>

                                    <Card
                                        className="cursor-pointer hover:bg-gray-50"
                                        onClick={() =>
                                            setDocApprovalsOpen(true)
                                        }
                                    >
                                        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                                            <CardTitle className="text-sm font-medium">
                                                Pending Document Approvals
                                            </CardTitle>
                                            <Clock className="h-4 w-4 text-muted-foreground" />
                                        </CardHeader>
                                        <CardContent>
                                            <div className="text-2xl font-bold">
                                                {/* Filter pending approvals based on the active workspace */}
                                                {
                                                    getPendingDocumentApprovals().filter(
                                                        (doc) => {
                                                            if (
                                                                activeWorkspace ===
                                                                "all"
                                                            )
                                                                return true;
                                                            if (
                                                                activeWorkspace ===
                                                                "others"
                                                            ) {
                                                                return ![
                                                                    "patents",
                                                                    "financial",
                                                                    "legal",
                                                                ].includes(
                                                                    doc.workspace,
                                                                );
                                                            }
                                                            return (
                                                                doc.workspace ===
                                                                activeWorkspace
                                                            );
                                                        },
                                                    ).length
                                                }
                                            </div>
                                            <p className="text-xs text-muted-foreground">
                                                Documents in{" "}
                                                <span className="font-semibold text-blue-600 capitalize">
                                                    {activeWorkspace === "all"
                                                        ? "all workspaces"
                                                        : activeWorkspace}
                                                </span>{" "}
                                                that require your action
                                            </p>
                                        </CardContent>
                                    </Card>

                                    <Card>
                                        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                                            <CardTitle className="text-sm font-medium">
                                                Organization
                                            </CardTitle>
                                            <Building2 className="h-4 w-4 text-muted-foreground" />
                                        </CardHeader>
                                        <CardContent>
                                            <div className="text-2xl font-bold">
                                                {/* FIXED: Filter to count only 'Active' or 'active' members */}
                                                {
                                                    members.filter(
                                                        (m) =>
                                                            m.status ===
                                                                "Active" ||
                                                            m.status ===
                                                                "active",
                                                    ).length
                                                }
                                            </div>
                                            <p className="text-xs text-muted-foreground">
                                                Active members
                                            </p>
                                        </CardContent>
                                    </Card>
                                </div>

                                {/* Recent Activity */}
                                <Card>
                                    <CardHeader>
                                        <CardTitle>Recent Activity</CardTitle>
                                        <CardDescription>
                                            Latest document uploads and
                                            verifications
                                        </CardDescription>
                                    </CardHeader>
                                    <CardContent>
                                        <div className="space-y-6">
                                            {/* 1. PENDING ACTIONS SECTION (Orange Highlights) */}
                                            {(getPendingDocumentApprovals()
                                                .length > 0 ||
                                                getPendingMemberApprovals()
                                                    .length > 0) && (
                                                <div className="rounded-lg border border-orange-200 bg-orange-50 p-4">
                                                    <div className="mb-4 flex items-center text-orange-800 font-semibold">
                                                        <AlertCircle className="mr-2 h-5 w-5" />
                                                        Requires Your Approval
                                                    </div>

                                                    <div className="overflow-hidden rounded-md border border-orange-100 bg-white">
                                                        <Table>
                                                            <TableHeader>
                                                                <TableRow className="border-orange-100 hover:bg-orange-50/50">
                                                                    <TableHead className="text-orange-900">
                                                                        Type
                                                                    </TableHead>
                                                                    <TableHead className="text-orange-900">
                                                                        Name /
                                                                        Details
                                                                    </TableHead>
                                                                    <TableHead className="text-orange-900">
                                                                        Request
                                                                        By
                                                                    </TableHead>
                                                                    <TableHead className="text-orange-900">
                                                                        Actions
                                                                    </TableHead>
                                                                </TableRow>
                                                            </TableHeader>
                                                            <TableBody>
                                                                {/* --- NEW MEMBER PROPOSALS --- */}
                                                                {getPendingMemberApprovals().map(
                                                                    (
                                                                        proposal,
                                                                    ) => (
                                                                        <TableRow
                                                                            key={
                                                                                proposal.id
                                                                            }
                                                                            className="border-orange-100 hover:bg-orange-50/30"
                                                                        >
                                                                            <TableCell>
                                                                                <Badge
                                                                                    variant="outline"
                                                                                    className="border-purple-200 bg-purple-50 text-purple-700"
                                                                                >
                                                                                    New
                                                                                    Member
                                                                                </Badge>
                                                                            </TableCell>
                                                                            <TableCell className="font-medium text-gray-900">
                                                                                <div className="flex flex-col">
                                                                                    <span>
                                                                                        {
                                                                                            proposal.name
                                                                                        }
                                                                                    </span>
                                                                                    <span className="text-xs text-gray-500">
                                                                                        {
                                                                                            proposal.email
                                                                                        }{" "}
                                                                                        (
                                                                                        {
                                                                                            proposal.role
                                                                                        }

                                                                                        )
                                                                                    </span>
                                                                                </div>
                                                                            </TableCell>
                                                                            <TableCell>
                                                                                {
                                                                                    proposal.requestedBy
                                                                                }
                                                                            </TableCell>
                                                                            <TableCell>
                                                                                <div className="flex items-center gap-2">
                                                                                    <Button
                                                                                        size="sm"
                                                                                        className="h-8 bg-green-600 hover:bg-green-700 text-white border-0"
                                                                                        onClick={() =>
                                                                                            handleMemberApproval(
                                                                                                proposal.id,
                                                                                                true,
                                                                                            )
                                                                                        }
                                                                                        disabled={
                                                                                            loading
                                                                                        }
                                                                                    >
                                                                                        <CheckCircle className="mr-1.5 h-3.5 w-3.5" />{" "}
                                                                                        Approve
                                                                                    </Button>
                                                                                    <Button
                                                                                        size="sm"
                                                                                        variant="destructive"
                                                                                        className="h-8"
                                                                                        onClick={() =>
                                                                                            handleMemberApproval(
                                                                                                proposal.id,
                                                                                                false,
                                                                                            )
                                                                                        }
                                                                                        disabled={
                                                                                            loading
                                                                                        }
                                                                                    >
                                                                                        <LogOut className="mr-1.5 h-3.5 w-3.5 rotate-180" />{" "}
                                                                                        Decline
                                                                                    </Button>
                                                                                </div>
                                                                            </TableCell>
                                                                        </TableRow>
                                                                    ),
                                                                )}

                                                                {/* --- DOCUMENT PROPOSALS --- */}
                                                                {getPendingDocumentApprovals().map(
                                                                    (doc) => (
                                                                        <TableRow
                                                                            key={
                                                                                doc.id
                                                                            }
                                                                            className="border-orange-100 hover:bg-orange-50/30"
                                                                        >
                                                                            <TableCell>
                                                                                <Badge
                                                                                    variant="outline"
                                                                                    className="border-blue-200 bg-blue-50 text-blue-700"
                                                                                >
                                                                                    Document
                                                                                </Badge>
                                                                            </TableCell>
                                                                            <TableCell className="font-medium text-gray-900">
                                                                                <div className="flex items-center">
                                                                                    <FileText className="mr-2 h-4 w-4 text-gray-400" />
                                                                                    {
                                                                                        doc.name
                                                                                    }
                                                                                </div>
                                                                            </TableCell>
                                                                            <TableCell>
                                                                                {
                                                                                    doc.uploadedBy
                                                                                }
                                                                            </TableCell>
                                                                            <TableCell>
                                                                                <div className="flex items-center gap-2">
                                                                                    <Button
                                                                                        size="sm"
                                                                                        variant="outline"
                                                                                        className="h-8 bg-white border-orange-200 text-orange-700 hover:bg-orange-50"
                                                                                        onClick={() =>
                                                                                            handleViewFile(
                                                                                                doc,
                                                                                            )
                                                                                        }
                                                                                    >
                                                                                        <Eye className="mr-1.5 h-3.5 w-3.5" />{" "}
                                                                                        View
                                                                                    </Button>
                                                                                    <Button
                                                                                        size="sm"
                                                                                        className="h-8 bg-green-600 hover:bg-green-700 text-white border-0"
                                                                                        onClick={() =>
                                                                                            handleDocumentApproval(
                                                                                                doc.id,
                                                                                                true,
                                                                                            )
                                                                                        }
                                                                                        disabled={
                                                                                            loading
                                                                                        }
                                                                                    >
                                                                                        <CheckCircle className="mr-1.5 h-3.5 w-3.5" />{" "}
                                                                                        Approve
                                                                                    </Button>
                                                                                    <Button
                                                                                        size="sm"
                                                                                        variant="destructive"
                                                                                        className="h-8"
                                                                                        onClick={() =>
                                                                                            handleDocumentApproval(
                                                                                                doc.id,
                                                                                                false,
                                                                                            )
                                                                                        }
                                                                                        disabled={
                                                                                            loading
                                                                                        }
                                                                                    >
                                                                                        <LogOut className="mr-1.5 h-3.5 w-3.5 rotate-180" />{" "}
                                                                                        Decline
                                                                                    </Button>
                                                                                </div>
                                                                            </TableCell>
                                                                        </TableRow>
                                                                    ),
                                                                )}
                                                            </TableBody>
                                                        </Table>
                                                    </div>
                                                </div>
                                            )}

                                            {/* 2. ALL HISTORY SECTION */}
                                            <div>
                                                {(getPendingDocumentApprovals()
                                                    .length > 0 ||
                                                    getPendingMemberApprovals()
                                                        .length > 0) && (
                                                    <h3 className="mb-4 text-sm font-medium text-gray-500 uppercase tracking-wider">
                                                        All Activity History
                                                    </h3>
                                                )}

                                                {documents.length === 0 ? (
                                                    <div className="text-center py-8 text-gray-500 border rounded-lg border-dashed">
                                                        <FileText className="mx-auto h-12 w-12 text-gray-300 mb-4" />
                                                        <p>
                                                            No documents
                                                            uploaded yet
                                                        </p>
                                                    </div>
                                                ) : (
                                                    <Table>
                                                        <TableHeader>
                                                            <TableRow>
                                                                <TableHead>
                                                                    File Name
                                                                </TableHead>
                                                                <TableHead>
                                                                    Uploaded By
                                                                </TableHead>
                                                                <TableHead>
                                                                    Upload Date
                                                                </TableHead>
                                                                <TableHead>
                                                                    Status
                                                                </TableHead>
                                                                <TableHead>
                                                                    Approvals
                                                                </TableHead>
                                                                <TableHead>
                                                                    Actions
                                                                </TableHead>
                                                            </TableRow>
                                                        </TableHeader>
                                                        <TableBody>
                                                            {getFilteredFiles()
                                                                .slice(0, 5)
                                                                .map((file) => (
                                                                    <React.Fragment
                                                                        key={
                                                                            file.id
                                                                        }
                                                                    >
                                                                        {/* --- MAIN ROW (LATEST VERSION) --- */}
                                                                        <TableRow
                                                                            key={
                                                                                file.id
                                                                            }
                                                                            className="cursor-pointer hover:bg-gray-50 transition-colors"
                                                                            onClick={(
                                                                                e,
                                                                            ) => {
                                                                                // If it has history, toggle expand. If not, open view.
                                                                                if (
                                                                                    file.historyChain &&
                                                                                    file
                                                                                        .historyChain
                                                                                        .length >
                                                                                        0
                                                                                ) {
                                                                                    toggleDocExpansion(
                                                                                        file.id,
                                                                                    );
                                                                                } else {
                                                                                    handleViewFile(
                                                                                        file,
                                                                                    );
                                                                                }
                                                                            }}
                                                                        >
                                                                            <TableCell className="font-medium">
                                                                                <div className="flex items-center gap-2">
                                                                                    {/* EXPAND/COLLAPSE CHEVRON */}
                                                                                    {file.historyChain &&
                                                                                    file
                                                                                        .historyChain
                                                                                        .length >
                                                                                        0 ? (
                                                                                        <button
                                                                                            onClick={(
                                                                                                e,
                                                                                            ) => {
                                                                                                e.stopPropagation();
                                                                                                toggleDocExpansion(
                                                                                                    file.id,
                                                                                                );
                                                                                            }}
                                                                                            className="p-1 hover:bg-gray-200 rounded text-gray-600"
                                                                                        >
                                                                                            {expandedDocs[
                                                                                                file
                                                                                                    .id
                                                                                            ] ? (
                                                                                                <ChevronDown className="h-4 w-4" />
                                                                                            ) : (
                                                                                                <ChevronRight className="h-4 w-4" />
                                                                                            )}
                                                                                        </button>
                                                                                    ) : (
                                                                                        <span className="w-6" /> // Spacer for alignment
                                                                                    )}

                                                                                    <FileText className="mr-2 h-4 w-4 text-gray-500" />
                                                                                    {
                                                                                        file.name
                                                                                    }

                                                                                    {file.version >
                                                                                        1 && (
                                                                                        <span className="ml-2 text-xs text-blue-600 bg-blue-50 px-2 py-0.5 rounded">
                                                                                            v
                                                                                            {
                                                                                                file.version
                                                                                            }
                                                                                        </span>
                                                                                    )}
                                                                                </div>
                                                                            </TableCell>

                                                                            <TableCell>
                                                                                {
                                                                                    file.uploadedBy
                                                                                }
                                                                            </TableCell>
                                                                            <TableCell>
                                                                                {formatDate(
                                                                                    file.uploadDate,
                                                                                )}
                                                                            </TableCell>
                                                                            <TableCell>
                                                                                <Badge
                                                                                    variant={
                                                                                        file.status ===
                                                                                        "verified"
                                                                                            ? "default"
                                                                                            : file.status ===
                                                                                                    "rejected" ||
                                                                                                file.status ===
                                                                                                    "disputed"
                                                                                              ? "destructive"
                                                                                              : "secondary"
                                                                                    }
                                                                                    className={
                                                                                        file.status ===
                                                                                        "verified"
                                                                                            ? "bg-green-600 hover:bg-green-700 border-0"
                                                                                            : file.status ===
                                                                                                "rejected"
                                                                                              ? "bg-red-600 hover:bg-red-700 border-0"
                                                                                              : ""
                                                                                    }
                                                                                >
                                                                                    {file.status
                                                                                        .charAt(
                                                                                            0,
                                                                                        )
                                                                                        .toUpperCase() +
                                                                                        file.status.slice(
                                                                                            1,
                                                                                        )}
                                                                                </Badge>
                                                                            </TableCell>
                                                                            <TableCell>
                                                                                <span className="text-sm text-gray-600">
                                                                                    {getApprovalStatus(
                                                                                        file,
                                                                                    )}
                                                                                </span>
                                                                            </TableCell>
                                                                            <TableCell>
                                                                                <div className="flex items-center gap-2">
                                                                                    {/* Actions Logic (View/Update) */}
                                                                                    <Button
                                                                                        size="sm"
                                                                                        variant="ghost"
                                                                                        onClick={(
                                                                                            e,
                                                                                        ) => {
                                                                                            e.stopPropagation();
                                                                                            handleViewFile(
                                                                                                file,
                                                                                            );
                                                                                        }}
                                                                                    >
                                                                                        <Eye className="h-4 w-4 text-gray-500 hover:text-gray-700" />
                                                                                    </Button>
                                                                                    {file.status ===
                                                                                        "verified" && (
                                                                                        <Button
                                                                                            size="sm"
                                                                                            variant="outline"
                                                                                            className="h-8 px-2 text-blue-600 border-blue-600 hover:bg-blue-50"
                                                                                            onClick={(
                                                                                                e,
                                                                                            ) => {
                                                                                                e.stopPropagation();
                                                                                                setDocToUpdate(
                                                                                                    file,
                                                                                                );
                                                                                                setUpdateDocOpen(
                                                                                                    true,
                                                                                                );
                                                                                            }}
                                                                                        >
                                                                                            <Upload className="h-3 w-3 mr-1" />{" "}
                                                                                            Update
                                                                                        </Button>
                                                                                    )}
                                                                                </div>
                                                                            </TableCell>
                                                                        </TableRow>

                                                                        {/* --- EXPANDED HISTORY ROWS --- */}
                                                                        {expandedDocs[
                                                                            file
                                                                                .id
                                                                        ] &&
                                                                            file.historyChain?.map(
                                                                                (
                                                                                    histDoc,
                                                                                ) => (
                                                                                    <TableRow
                                                                                        key={
                                                                                            histDoc.id
                                                                                        }
                                                                                        className="bg-gray-50/50 hover:bg-gray-100/50"
                                                                                    >
                                                                                        <TableCell className="pl-12 font-medium text-gray-600">
                                                                                            <div className="flex items-center gap-2">
                                                                                                <span className="text-xs border px-1 rounded bg-white">
                                                                                                    v
                                                                                                    {
                                                                                                        histDoc.version
                                                                                                    }
                                                                                                </span>
                                                                                                <span>
                                                                                                    {
                                                                                                        histDoc.name
                                                                                                    }
                                                                                                </span>
                                                                                            </div>
                                                                                        </TableCell>
                                                                                        <TableCell className="text-gray-500 text-sm">
                                                                                            {
                                                                                                histDoc.uploadedBy
                                                                                            }
                                                                                        </TableCell>
                                                                                        <TableCell className="text-gray-500 text-sm">
                                                                                            {formatDate(
                                                                                                histDoc.uploadDate,
                                                                                            )}
                                                                                        </TableCell>
                                                                                        <TableCell>
                                                                                            <Badge
                                                                                                variant="outline"
                                                                                                className="text-gray-500 border-gray-300"
                                                                                            >
                                                                                                Archived
                                                                                            </Badge>
                                                                                        </TableCell>
                                                                                        <TableCell className="text-sm text-gray-400">
                                                                                            —
                                                                                        </TableCell>
                                                                                        <TableCell>
                                                                                            <Button
                                                                                                size="sm"
                                                                                                variant="ghost"
                                                                                                onClick={(
                                                                                                    e,
                                                                                                ) => {
                                                                                                    e.stopPropagation();
                                                                                                    handleViewFile(
                                                                                                        histDoc,
                                                                                                    );
                                                                                                }}
                                                                                            >
                                                                                                <Eye className="h-4 w-4 text-gray-400" />
                                                                                            </Button>
                                                                                        </TableCell>
                                                                                    </TableRow>
                                                                                ),
                                                                            )}
                                                                    </React.Fragment>
                                                                ))}
                                                        </TableBody>
                                                    </Table>
                                                )}
                                            </div>
                                        </div>
                                    </CardContent>
                                </Card>
                            </div>
                        )}

                        {/* Upload Tab */}
                        {activeTab === "upload" && (
                            <div className="space-y-6">
                                <Card>
                                    <CardHeader>
                                        <CardTitle>Upload Documents</CardTitle>
                                        <CardDescription>
                                            Upload documents to the{" "}
                                            {activeWorkspace === "all"
                                                ? "general"
                                                : workspaces.find(
                                                      (w) =>
                                                          w.id ===
                                                          activeWorkspace,
                                                  )?.name}{" "}
                                            workspace. Files require approval
                                            from multiple members before being
                                            verified on the blockchain.
                                        </CardDescription>
                                    </CardHeader>
                                    <CardContent>
                                        {/* Workspace Selection Dropdown */}
                                        <div className="mb-6 max-w-xs">
                                            <Label htmlFor="workspace-select">
                                                Select Document Category
                                            </Label>
                                            <Select
                                                value={
                                                    activeWorkspace === "all"
                                                        ? "others"
                                                        : activeWorkspace
                                                }
                                                onValueChange={(value) =>
                                                    setActiveWorkspace(value)
                                                }
                                            >
                                                <SelectTrigger id="workspace-select">
                                                    <SelectValue placeholder="Select category" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    <SelectItem value="patents">
                                                        Patents
                                                    </SelectItem>
                                                    <SelectItem value="financial">
                                                        Financial
                                                    </SelectItem>
                                                    <SelectItem value="legal">
                                                        Legal Documents
                                                    </SelectItem>
                                                    <SelectItem value="others">
                                                        Others
                                                    </SelectItem>
                                                </SelectContent>
                                            </Select>
                                        </div>

                                        {/* File Input & Drop Zone */}
                                        <input
                                            ref={fileInputRef}
                                            type="file"
                                            multiple
                                            onChange={handleFileInputChange}
                                            className="hidden"
                                            accept=".pdf,.doc,.docx,.xls,.xlsx"
                                        />
                                        <div
                                            className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors cursor-pointer ${
                                                dragActive
                                                    ? "border-blue-500 bg-blue-50"
                                                    : "border-gray-300 hover:border-gray-400"
                                            }`}
                                            onDragEnter={handleDrag}
                                            onDragLeave={handleDrag}
                                            onDrop={handleDrop}
                                            onClick={handleUploadClick}
                                        >
                                            <Upload className="mx-auto h-12 w-12 text-gray-400 mb-4" />
                                            <div className="text-lg font-medium text-gray-900 mb-2">
                                                Drop files here or click to
                                                upload
                                            </div>
                                            <div className="text-sm text-gray-500 mb-4">
                                                Uploading to:{" "}
                                                <strong className="capitalize">
                                                    {activeWorkspace === "all"
                                                        ? "Others"
                                                        : activeWorkspace}
                                                </strong>
                                            </div>
                                            <Button disabled={loading}>
                                                {loading ? (
                                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                ) : (
                                                    <Upload className="mr-2 h-4 w-4" />
                                                )}
                                                {loading
                                                    ? "Uploading..."
                                                    : "Choose Files"}
                                            </Button>
                                        </div>
                                    </CardContent>
                                </Card>

                                {/* Upload History */}
                                <Card>
                                    <CardHeader>
                                        <CardTitle>Upload History</CardTitle>
                                        <CardDescription>
                                            All uploaded documents with their
                                            cryptographic hashes and approval
                                            status.
                                        </CardDescription>
                                    </CardHeader>
                                    <CardContent>
                                        {documents.length === 0 ? (
                                            <div className="text-center py-8 text-gray-500">
                                                <FileText className="mx-auto h-12 w-12 text-gray-300 mb-4" />
                                                <p>No documents uploaded yet</p>
                                            </div>
                                        ) : (
                                            <Table>
                                                <TableHeader>
                                                    <TableRow>
                                                        <TableHead>
                                                            File Name
                                                        </TableHead>
                                                        <TableHead>
                                                            Size
                                                        </TableHead>
                                                        <TableHead>
                                                            Uploaded By
                                                        </TableHead>
                                                        <TableHead>
                                                            Upload Date
                                                        </TableHead>
                                                        <TableHead>
                                                            SHA-256 Hash
                                                        </TableHead>
                                                        <TableHead>
                                                            Approvals
                                                        </TableHead>
                                                        <TableHead>
                                                            Status
                                                        </TableHead>
                                                    </TableRow>
                                                </TableHeader>
                                                <TableBody>
                                                    {getFilteredFiles().map(
                                                        (file) => (
                                                            <TableRow
                                                                key={file.id}
                                                            >
                                                                <TableCell className="font-medium">
                                                                    <div className="flex items-center">
                                                                        <FileText className="mr-2 h-4 w-4 text-gray-500" />
                                                                        {
                                                                            file.name
                                                                        }
                                                                    </div>
                                                                </TableCell>
                                                                <TableCell>
                                                                    {formatFileSize(
                                                                        file.size,
                                                                    )}
                                                                </TableCell>
                                                                <TableCell>
                                                                    {
                                                                        file.uploadedBy
                                                                    }
                                                                </TableCell>
                                                                <TableCell>
                                                                    {formatDate(
                                                                        file.uploadDate,
                                                                    )}
                                                                </TableCell>
                                                                <TableCell>
                                                                    <div className="font-mono text-xs bg-gray-100 p-1 rounded max-w-xs truncate">
                                                                        {
                                                                            file.hash
                                                                        }
                                                                    </div>
                                                                </TableCell>
                                                                <TableCell>
                                                                    <span className="text-sm">
                                                                        {getApprovalStatus(
                                                                            file,
                                                                        )}
                                                                    </span>
                                                                </TableCell>
                                                                <TableCell>
                                                                    <Badge
                                                                        variant={
                                                                            file.status ===
                                                                            "verified"
                                                                                ? "default"
                                                                                : file.status ===
                                                                                        "rejected" ||
                                                                                    file.status ===
                                                                                        "failed"
                                                                                  ? "destructive" // Red for rejected
                                                                                  : "secondary" // Gray/Yellow for pending
                                                                        }
                                                                        className={
                                                                            file.status ===
                                                                            "verified"
                                                                                ? "bg-green-600 hover:bg-green-700 border-0"
                                                                                : file.status ===
                                                                                    "rejected"
                                                                                  ? "bg-red-600 hover:bg-red-700 border-0"
                                                                                  : ""
                                                                        }
                                                                    >
                                                                        {file.status ===
                                                                            "verified" && (
                                                                            <CheckCircle className="mr-1 h-3 w-3" />
                                                                        )}
                                                                        {file.status ===
                                                                            "pending" && (
                                                                            <Clock className="mr-1 h-3 w-3" />
                                                                        )}
                                                                        {(file.status ===
                                                                            "rejected" ||
                                                                            file.status ===
                                                                                "failed") && (
                                                                            <AlertCircle className="mr-1 h-3 w-3" />
                                                                        )}
                                                                        {file.status
                                                                            .charAt(
                                                                                0,
                                                                            )
                                                                            .toUpperCase() +
                                                                            file.status.slice(
                                                                                1,
                                                                            )}
                                                                    </Badge>
                                                                </TableCell>
                                                            </TableRow>
                                                        ),
                                                    )}
                                                </TableBody>
                                            </Table>
                                        )}
                                    </CardContent>
                                </Card>
                            </div>
                        )}

                        {/* Verify Tab */}
                        {activeTab === "verify" && (
                            <div className="space-y-6">
                                <Card>
                                    <CardHeader>
                                        <CardTitle>
                                            Document Verification Engine
                                        </CardTitle>
                                        <CardDescription>
                                            Upload any document to verify its
                                            integrity and authenticity against
                                            the blockchain ledger
                                        </CardDescription>
                                    </CardHeader>
                                    <CardContent className="space-y-6">
                                        {/* File Upload Verification */}
                                        <div className="space-y-4">
                                            <h3 className="text-lg font-medium">
                                                File Verification
                                            </h3>
                                            <div
                                                className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors cursor-pointer ${
                                                    dragActive
                                                        ? "border-blue-500 bg-blue-50"
                                                        : "border-gray-300 hover:border-gray-400"
                                                }`}
                                                onDragEnter={handleDrag}
                                                onDragLeave={handleDrag}
                                                onDragOver={handleDrag}
                                                onDrop={handleDrop}
                                                onClick={() => {
                                                    const input =
                                                        document.createElement(
                                                            "input",
                                                        );
                                                    input.type = "file";
                                                    input.accept =
                                                        ".pdf,.doc,.docx,.xls,.xlsx,.txt,.jpg,.png";
                                                    input.onchange = (e) => {
                                                        const file = (
                                                            e.target as HTMLInputElement
                                                        ).files?.[0];
                                                        if (file)
                                                            handleFileVerification(
                                                                file,
                                                            );
                                                    };
                                                    input.click();
                                                }}
                                            >
                                                <Shield className="mx-auto h-12 w-12 text-blue-400 mb-4" />
                                                <div className="text-lg font-medium text-gray-900 mb-2">
                                                    Drop file here to verify
                                                    integrity
                                                </div>
                                                <div className="text-sm text-gray-500 mb-4">
                                                    Upload any document to
                                                    instantly verify if it
                                                    exists in the blockchain
                                                    ledger and check its
                                                    authenticity
                                                </div>
                                                <Button>
                                                    <Upload className="mr-2 h-4 w-4" />
                                                    Choose File to Verify
                                                </Button>
                                            </div>

                                            {verificationResult.status && (
                                                <div
                                                    className={`p-4 rounded-lg border ${
                                                        verificationResult.status ===
                                                        "verified"
                                                            ? "bg-green-50 border-green-200"
                                                            : verificationResult.status ===
                                                                "tampered"
                                                              ? "bg-red-50 border-red-200"
                                                              : "bg-yellow-50 border-yellow-200"
                                                    }`}
                                                >
                                                    <div className="flex items-center mb-2">
                                                        {verificationResult.status ===
                                                            "verified" && (
                                                            <>
                                                                <CheckCircle className="h-5 w-5 text-green-600 mr-2" />
                                                                <span className="text-green-800 font-medium">
                                                                    ✅ DOCUMENT
                                                                    VERIFIED
                                                                </span>
                                                            </>
                                                        )}
                                                        {verificationResult.status ===
                                                            "tampered" && (
                                                            <>
                                                                <AlertCircle className="h-5 w-5 text-red-600 mr-2" />
                                                                <span className="text-red-800 font-medium">
                                                                    ❌ DOCUMENT
                                                                    TAMPERED
                                                                </span>
                                                            </>
                                                        )}
                                                        {verificationResult.status ===
                                                            "not_found" && (
                                                            <>
                                                                <AlertCircle className="h-5 w-5 text-yellow-600 mr-2" />
                                                                <span className="text-yellow-800 font-medium">
                                                                    ⚠️ DOCUMENT
                                                                    NOT FOUND
                                                                </span>
                                                            </>
                                                        )}
                                                    </div>
                                                    <p
                                                        className="text-sm"
                                                        style={{
                                                            color:
                                                                verificationResult.status ===
                                                                "verified"
                                                                    ? "#065f46"
                                                                    : verificationResult.status ===
                                                                        "tampered"
                                                                      ? "#991b1b"
                                                                      : "#92400e",
                                                        }}
                                                    >
                                                        {
                                                            verificationResult.details
                                                        }
                                                    </p>
                                                    {verificationResult.status ===
                                                        "verified" &&
                                                        verificationResult.hash && (
                                                            <div className="mt-3 p-2 bg-white rounded border">
                                                                <p className="text-xs text-gray-600 mb-1">
                                                                    Document
                                                                    SHA-256
                                                                    Hash:
                                                                </p>
                                                                <p className="font-mono text-xs text-gray-800 break-all">
                                                                    {
                                                                        verificationResult.hash
                                                                    }
                                                                </p>
                                                            </div>
                                                        )}
                                                </div>
                                            )}
                                        </div>

                                        {/* Advanced Hash Verification (Optional) */}
                                        <div className="space-y-4">
                                            <div className="flex items-center justify-between">
                                                <h3 className="text-lg font-medium">
                                                    Advanced: Manual Hash
                                                    Verification
                                                </h3>
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={() =>
                                                        setShowAdvancedVerification(
                                                            !showAdvancedVerification,
                                                        )
                                                    }
                                                >
                                                    {showAdvancedVerification
                                                        ? "Hide"
                                                        : "Show"}{" "}
                                                    Advanced Options
                                                </Button>
                                            </div>

                                            {showAdvancedVerification && (
                                                <div className="space-y-4 p-4 border rounded-lg bg-gray-50">
                                                    <div className="space-y-2">
                                                        <Label htmlFor="hash-input">
                                                            SHA-256 Hash
                                                        </Label>
                                                        <Input
                                                            id="hash-input"
                                                            placeholder="Enter the 64-character SHA-256 hash..."
                                                            value={verifyHash}
                                                            onChange={(e) =>
                                                                setVerifyHash(
                                                                    e.target
                                                                        .value,
                                                                )
                                                            }
                                                            className="font-mono"
                                                        />
                                                    </div>
                                                    <Button
                                                        className="w-full"
                                                        disabled={
                                                            verifyHash.length !==
                                                            64
                                                        }
                                                        onClick={async () => {
                                                            // CALL THE API
                                                            try {
                                                                const response =
                                                                    await apiCall(
                                                                        "/documents/verify",
                                                                        {
                                                                            method: "POST",
                                                                            body: JSON.stringify(
                                                                                {
                                                                                    hash: verifyHash,
                                                                                },
                                                                            ),
                                                                        },
                                                                    );

                                                                if (response) {
                                                                    setVerificationResult(
                                                                        {
                                                                            status:
                                                                                response.status ===
                                                                                "verified"
                                                                                    ? "verified"
                                                                                    : response.status ===
                                                                                        "unverified"
                                                                                      ? "tampered"
                                                                                      : "not_found",
                                                                            details:
                                                                                response.message,
                                                                            hash: verifyHash,
                                                                        },
                                                                    );
                                                                }
                                                            } catch (e) {
                                                                toast.error(
                                                                    "Verification check failed",
                                                                );
                                                            }
                                                        }}
                                                    >
                                                        <Hash className="mr-2 h-4 w-4" />
                                                        Verify Hash
                                                    </Button>
                                                </div>
                                            )}
                                        </div>

                                        {/* Document Ledger for Auditors */}
                                        {currentUser?.role === "Auditor" && (
                                            <div className="space-y-4">
                                                <h3 className="text-lg font-medium">
                                                    Authorized Document Ledger
                                                </h3>
                                                <Card>
                                                    <CardContent className="pt-4">
                                                        {documents.length ===
                                                        0 ? (
                                                            <div className="text-center py-8 text-gray-500">
                                                                <FileText className="mx-auto h-12 w-12 text-gray-300 mb-4" />
                                                                <p>
                                                                    No documents
                                                                    available
                                                                    for audit
                                                                </p>
                                                            </div>
                                                        ) : (
                                                            <Table>
                                                                <TableHeader>
                                                                    <TableRow>
                                                                        <TableHead>
                                                                            Document
                                                                            Name
                                                                        </TableHead>
                                                                        <TableHead>
                                                                            Upload
                                                                            Date
                                                                        </TableHead>
                                                                        <TableHead>
                                                                            SHA-256
                                                                            Hash
                                                                        </TableHead>
                                                                        <TableHead>
                                                                            Workspace
                                                                        </TableHead>
                                                                        <TableHead>
                                                                            Status
                                                                        </TableHead>
                                                                    </TableRow>
                                                                </TableHeader>
                                                                <TableBody>
                                                                    {documents
                                                                        .filter(
                                                                            (
                                                                                file,
                                                                            ) =>
                                                                                // Filter based on auditor's workspace access
                                                                                currentUser?.role ===
                                                                                "Auditor"
                                                                                    ? [
                                                                                          "patents",
                                                                                          "financial",
                                                                                      ].includes(
                                                                                          file.workspace,
                                                                                      )
                                                                                    : true,
                                                                        )
                                                                        .map(
                                                                            (
                                                                                file,
                                                                            ) => (
                                                                                <TableRow
                                                                                    key={
                                                                                        file.id
                                                                                    }
                                                                                >
                                                                                    <TableCell className="font-medium">
                                                                                        <div className="flex items-center">
                                                                                            <FileText className="mr-2 h-4 w-4 text-gray-500" />
                                                                                            {
                                                                                                file.name
                                                                                            }
                                                                                        </div>
                                                                                    </TableCell>
                                                                                    <TableCell>
                                                                                        {formatDate(
                                                                                            file.uploadDate,
                                                                                        )}
                                                                                    </TableCell>
                                                                                    <TableCell>
                                                                                        <div className="font-mono text-xs bg-gray-100 p-1 rounded max-w-xs truncate">
                                                                                            {
                                                                                                file.hash
                                                                                            }
                                                                                        </div>
                                                                                    </TableCell>
                                                                                    <TableCell>
                                                                                        <Badge
                                                                                            variant="secondary"
                                                                                            className="text-xs"
                                                                                        >
                                                                                            {
                                                                                                file.workspace
                                                                                            }
                                                                                        </Badge>
                                                                                    </TableCell>
                                                                                    <TableCell>
                                                                                        <Badge
                                                                                            variant={
                                                                                                file.status ===
                                                                                                "verified"
                                                                                                    ? "default"
                                                                                                    : file.status ===
                                                                                                        "pending"
                                                                                                      ? "secondary"
                                                                                                      : "destructive"
                                                                                            }
                                                                                        >
                                                                                            {file.status ===
                                                                                                "verified" && (
                                                                                                <CheckCircle className="mr-1 h-3 w-3" />
                                                                                            )}
                                                                                            {file.status ===
                                                                                                "pending" && (
                                                                                                <Clock className="mr-1 h-3 w-3" />
                                                                                            )}
                                                                                            {file.status ===
                                                                                                "failed" && (
                                                                                                <AlertCircle className="mr-1 h-3 w-3" />
                                                                                            )}
                                                                                            {file.status
                                                                                                .charAt(
                                                                                                    0,
                                                                                                )
                                                                                                .toUpperCase() +
                                                                                                file.status.slice(
                                                                                                    1,
                                                                                                )}
                                                                                        </Badge>
                                                                                    </TableCell>
                                                                                </TableRow>
                                                                            ),
                                                                        )}
                                                                </TableBody>
                                                            </Table>
                                                        )}
                                                    </CardContent>
                                                </Card>
                                            </div>
                                        )}
                                    </CardContent>
                                </Card>
                            </div>
                        )}

                        {/* History Tab */}
                        {/* History Tab */}
                        {activeTab === "history" && (
                            <div className="space-y-6">
                                <Card>
                                    <CardHeader>
                                        <CardTitle>
                                            Blockchain Audit Log
                                        </CardTitle>
                                        <CardDescription>
                                            Immutable forensic trail of all
                                            document state changes.
                                        </CardDescription>
                                    </CardHeader>
                                    <CardContent>
                                        <Table>
                                            <TableHeader>
                                                <TableRow>
                                                    <TableHead>
                                                        Document
                                                    </TableHead>
                                                    <TableHead>
                                                        Action
                                                    </TableHead>
                                                    <TableHead>
                                                        Timestamp
                                                    </TableHead>
                                                    <TableHead>
                                                        Content
                                                    </TableHead>
                                                    <TableHead>
                                                        Consensus Details
                                                    </TableHead>
                                                </TableRow>
                                            </TableHeader>
                                            <TableBody>
                                                {/* Filter to ensure unique Transaction IDs */}
                                                {auditTrail
                                                    .filter(
                                                        (entry, index, self) =>
                                                            index ===
                                                            self.findIndex(
                                                                (t) =>
                                                                    t.txId ===
                                                                    entry.txId,
                                                            ),
                                                    )
                                                    .map((entry, idx) => (
                                                        <TableRow key={idx}>
                                                            <TableCell className="font-medium">
                                                                {entry.docName}
                                                                {/* Check if the ledger data contains version info */}
                                                                {entry.data
                                                                    .version >
                                                                    1 && (
                                                                    <span className="ml-2 text-xs text-gray-500">
                                                                        (v
                                                                        {
                                                                            entry
                                                                                .data
                                                                                .version
                                                                        }
                                                                        )
                                                                    </span>
                                                                )}
                                                            </TableCell>
                                                            <TableCell>
                                                                <Badge variant="outline">
                                                                    {/* Make the action label clearer */}
                                                                    {entry.data
                                                                        .Status ===
                                                                    "MODIFICATION_PROPOSED"
                                                                        ? "Update Request"
                                                                        : entry
                                                                              .data
                                                                              .Status}
                                                                </Badge>
                                                            </TableCell>
                                                            <TableCell>
                                                                {new Date(
                                                                    entry.timestamp,
                                                                ).toLocaleString()}
                                                            </TableCell>

                                                            {/* VIEW CONTENT BUTTON */}
                                                            <TableCell>
                                                                <Button
                                                                    size="sm"
                                                                    variant="ghost"
                                                                    className="text-blue-600 hover:text-blue-800"
                                                                    onClick={() => {
                                                                        const token =
                                                                            localStorage.getItem(
                                                                                "token",
                                                                            );
                                                                        setViewingDoc(
                                                                            {
                                                                                url: `${API_BASE_URL}/documents/${entry.docId}/content?token=${token}`,
                                                                                name: entry.docName,
                                                                            },
                                                                        );
                                                                    }}
                                                                >
                                                                    <Eye className="h-4 w-4 mr-1" />{" "}
                                                                    View
                                                                </Button>
                                                            </TableCell>

                                                            {/* DETAILS POPOVER */}
                                                            <TableCell>
                                                                <Dialog>
                                                                    <DialogTrigger
                                                                        asChild
                                                                    >
                                                                        <Button
                                                                            size="sm"
                                                                            variant="outline"
                                                                        >
                                                                            Details
                                                                        </Button>
                                                                    </DialogTrigger>
                                                                    <DialogContent>
                                                                        <DialogHeader>
                                                                            <DialogTitle>
                                                                                Consensus
                                                                                Details
                                                                            </DialogTitle>
                                                                            <DialogDescription>
                                                                                Transaction:{" "}
                                                                                {
                                                                                    entry.txId
                                                                                }
                                                                            </DialogDescription>
                                                                        </DialogHeader>
                                                                        <div className="mt-4 bg-gray-100 p-3 rounded-md text-sm border border-gray-200">
                                                                            <div className="flex justify-between items-center">
                                                                                <span className="font-semibold text-gray-700">
                                                                                    Event
                                                                                    Timestamp:
                                                                                </span>
                                                                                <span className="font-mono text-gray-600">
                                                                                    {new Date(
                                                                                        entry.timestamp,
                                                                                    ).toLocaleString()}
                                                                                </span>
                                                                            </div>
                                                                        </div>
                                                                        <div className="space-y-4">
                                                                            <div>
                                                                                <h4 className="font-semibold text-green-700">
                                                                                    Approvers
                                                                                </h4>
                                                                                <ul className="list-disc pl-5">
                                                                                    {entry.approvers &&
                                                                                    entry
                                                                                        .approvers
                                                                                        .length >
                                                                                        0 ? (
                                                                                        entry.approvers.map(
                                                                                            (
                                                                                                email: string,
                                                                                            ) => (
                                                                                                <li
                                                                                                    key={
                                                                                                        email
                                                                                                    }
                                                                                                >
                                                                                                    {
                                                                                                        email
                                                                                                    }
                                                                                                </li>
                                                                                            ),
                                                                                        )
                                                                                    ) : (
                                                                                        <li className="text-gray-500 text-sm">
                                                                                            No
                                                                                            approvals
                                                                                            recorded
                                                                                            yet.
                                                                                        </li>
                                                                                    )}
                                                                                </ul>
                                                                            </div>

                                                                            {entry
                                                                                .data
                                                                                .Status ===
                                                                                "DOCUMENT_REJECTED" && (
                                                                                <div>
                                                                                    <h4 className="font-semibold text-red-700">
                                                                                        Rejected
                                                                                        By
                                                                                    </h4>
                                                                                    <p>
                                                                                        {entry
                                                                                            .data
                                                                                            .rejecter ||
                                                                                            "Unknown"}
                                                                                    </p>
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    </DialogContent>
                                                                </Dialog>
                                                            </TableCell>
                                                        </TableRow>
                                                    ))}
                                            </TableBody>
                                        </Table>
                                    </CardContent>
                                </Card>
                            </div>
                        )}

                        {/* Administration Tab */}
                        {/* Administration Tab */}
                        {activeTab === "administration" &&
                            currentUser?.role === "Admin" && (
                                <div className="space-y-6">
                                    <Tabs
                                        defaultValue="members"
                                        className="w-full"
                                    >
                                        <TabsList className="w-full">
                                            <TabsTrigger
                                                value="members"
                                                className="w-full"
                                            >
                                                Members
                                            </TabsTrigger>
                                        </TabsList>

                                        {/* Members Content */}
                                        <TabsContent
                                            value="members"
                                            className="space-y-4"
                                        >
                                            <Card>
                                                <CardHeader>
                                                    <div className="flex justify-between items-center">
                                                        <div>
                                                            <CardTitle>
                                                                Organization
                                                                Members
                                                            </CardTitle>
                                                            <CardDescription>
                                                                Manage your team
                                                                members and
                                                                their roles
                                                            </CardDescription>
                                                        </div>
                                                        <Dialog
                                                            open={
                                                                inviteMemberOpen
                                                            }
                                                            onOpenChange={
                                                                setInviteMemberOpen
                                                            }
                                                        >
                                                            <DialogTrigger
                                                                asChild
                                                            >
                                                                <Button>
                                                                    <Plus className="mr-2 h-4 w-4" />
                                                                    Invite
                                                                    Member
                                                                </Button>
                                                            </DialogTrigger>
                                                            <DialogContent className="sm:max-w-[500px]">
                                                                <DialogHeader>
                                                                    <DialogTitle>
                                                                        Invite
                                                                        New
                                                                        Member
                                                                    </DialogTitle>
                                                                    <DialogDescription>
                                                                        This
                                                                        will
                                                                        create
                                                                        an
                                                                        approval
                                                                        request
                                                                        that
                                                                        requires
                                                                        consensus
                                                                        from
                                                                        current
                                                                        members
                                                                    </DialogDescription>
                                                                </DialogHeader>
                                                                <div className="space-y-4">
                                                                    <div className="space-y-2">
                                                                        <Label htmlFor="invite-email">
                                                                            Email
                                                                            Address
                                                                        </Label>
                                                                        <Input
                                                                            id="invite-email"
                                                                            type="email"
                                                                            placeholder="colleague@company.com"
                                                                            value={
                                                                                inviteForm.email
                                                                            }
                                                                            onChange={(
                                                                                e,
                                                                            ) =>
                                                                                setInviteForm(
                                                                                    (
                                                                                        prev,
                                                                                    ) => ({
                                                                                        ...prev,
                                                                                        email: e
                                                                                            .target
                                                                                            .value,
                                                                                    }),
                                                                                )
                                                                            }
                                                                        />
                                                                    </div>
                                                                    <div className="space-y-2">
                                                                        <Label htmlFor="invite-name">
                                                                            Full
                                                                            Name
                                                                        </Label>
                                                                        <Input
                                                                            id="invite-name"
                                                                            placeholder="John Doe"
                                                                            value={
                                                                                inviteForm.name
                                                                            }
                                                                            onChange={(
                                                                                e,
                                                                            ) =>
                                                                                setInviteForm(
                                                                                    (
                                                                                        prev,
                                                                                    ) => ({
                                                                                        ...prev,
                                                                                        name: e
                                                                                            .target
                                                                                            .value,
                                                                                    }),
                                                                                )
                                                                            }
                                                                        />
                                                                    </div>
                                                                    <div className="space-y-2">
                                                                        <Label htmlFor="invite-role">
                                                                            Role
                                                                        </Label>
                                                                        <Select
                                                                            value={
                                                                                inviteForm.role
                                                                            }
                                                                            onValueChange={(
                                                                                value:
                                                                                    | "Admin"
                                                                                    | "Member",
                                                                            ) =>
                                                                                setInviteForm(
                                                                                    (
                                                                                        prev,
                                                                                    ) => ({
                                                                                        ...prev,
                                                                                        role: value,
                                                                                    }),
                                                                                )
                                                                            }
                                                                        >
                                                                            <SelectTrigger>
                                                                                <SelectValue />
                                                                            </SelectTrigger>
                                                                            <SelectContent>
                                                                                <SelectItem value="Admin">
                                                                                    Admin
                                                                                </SelectItem>
                                                                                <SelectItem value="Member">
                                                                                    Member
                                                                                </SelectItem>
                                                                            </SelectContent>
                                                                        </Select>
                                                                    </div>

                                                                    <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3">
                                                                        <div className="flex items-center">
                                                                            <AlertCircle className="h-4 w-4 text-yellow-600 mr-2" />
                                                                            <span className="text-sm font-medium text-yellow-800">
                                                                                Consensus
                                                                                Required
                                                                            </span>
                                                                        </div>

                                                                        <div className="space-y-2 mt-2">
                                                                            <Label htmlFor="invite-password">
                                                                                Temporary
                                                                                Password
                                                                            </Label>
                                                                            <Input
                                                                                id="invite-password"
                                                                                type="password"
                                                                                placeholder="Create a temp password"
                                                                                value={
                                                                                    inviteForm.password
                                                                                }
                                                                                onChange={(
                                                                                    e,
                                                                                ) =>
                                                                                    setInviteForm(
                                                                                        (
                                                                                            prev,
                                                                                        ) => ({
                                                                                            ...prev,
                                                                                            password:
                                                                                                e
                                                                                                    .target
                                                                                                    .value,
                                                                                        }),
                                                                                    )
                                                                                }
                                                                            />
                                                                        </div>
                                                                    </div>

                                                                    <div className="flex justify-end space-x-2">
                                                                        <Button
                                                                            variant="outline"
                                                                            onClick={() =>
                                                                                setInviteMemberOpen(
                                                                                    false,
                                                                                )
                                                                            }
                                                                        >
                                                                            Cancel
                                                                        </Button>
                                                                        <Button
                                                                            onClick={
                                                                                handleInviteMemberToOrg
                                                                            }
                                                                            disabled={
                                                                                loading
                                                                            }
                                                                        >
                                                                            {loading ? (
                                                                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                                            ) : (
                                                                                "Send Invitation"
                                                                            )}
                                                                        </Button>
                                                                    </div>
                                                                </div>
                                                            </DialogContent>
                                                        </Dialog>
                                                    </div>
                                                </CardHeader>
                                                <CardContent className="space-y-6">
                                                    {/* Current Members */}
                                                    <div>
                                                        <h3 className="text-lg font-medium mb-4">
                                                            Current Members
                                                        </h3>
                                                        <Table>
                                                            <TableHeader>
                                                                <TableRow>
                                                                    <TableHead>
                                                                        Name
                                                                    </TableHead>
                                                                    <TableHead>
                                                                        Email
                                                                    </TableHead>
                                                                    <TableHead>
                                                                        Role
                                                                    </TableHead>
                                                                    <TableHead>
                                                                        Status
                                                                    </TableHead>
                                                                </TableRow>
                                                            </TableHeader>
                                                            <TableBody>
                                                                {members.map(
                                                                    (
                                                                        member,
                                                                    ) => (
                                                                        <TableRow
                                                                            key={
                                                                                member.id
                                                                            }
                                                                        >
                                                                            <TableCell className="font-medium">
                                                                                {
                                                                                    member.name
                                                                                }
                                                                            </TableCell>
                                                                            <TableCell>
                                                                                {
                                                                                    member.email
                                                                                }
                                                                            </TableCell>
                                                                            <TableCell>
                                                                                <Badge variant="outline">
                                                                                    {
                                                                                        member.role
                                                                                    }
                                                                                </Badge>
                                                                            </TableCell>
                                                                            <TableCell>
                                                                                <Badge
                                                                                    variant={
                                                                                        member.status ===
                                                                                            "Active" ||
                                                                                        member.status ===
                                                                                            "active"
                                                                                            ? "default"
                                                                                            : "secondary"
                                                                                    }
                                                                                >
                                                                                    {
                                                                                        member.status
                                                                                    }
                                                                                </Badge>
                                                                            </TableCell>
                                                                        </TableRow>
                                                                    ),
                                                                )}
                                                            </TableBody>
                                                        </Table>
                                                    </div>

                                                    {/* Pending Member Approvals */}
                                                    {memberProposals.length >
                                                        0 && (
                                                        <div>
                                                            <h3 className="text-lg font-medium mb-4">
                                                                Pending Member
                                                                Approvals
                                                            </h3>
                                                            <div className="space-y-4">
                                                                {memberProposals.map(
                                                                    (
                                                                        proposal,
                                                                    ) => (
                                                                        <Card
                                                                            key={
                                                                                proposal.id
                                                                            }
                                                                            className="border-l-4 border-l-yellow-400"
                                                                        >
                                                                            <CardContent className="pt-4">
                                                                                <div className="flex justify-between items-start mb-4">
                                                                                    <div>
                                                                                        <h4 className="font-medium">
                                                                                            {
                                                                                                proposal.name
                                                                                            }
                                                                                        </h4>
                                                                                        <p className="text-sm text-gray-600">
                                                                                            {
                                                                                                proposal.email
                                                                                            }
                                                                                        </p>
                                                                                        <Badge
                                                                                            variant="outline"
                                                                                            className="mt-1"
                                                                                        >
                                                                                            {
                                                                                                proposal.role
                                                                                            }
                                                                                        </Badge>
                                                                                    </div>
                                                                                    <Badge variant="secondary">
                                                                                        {proposal.status.toUpperCase()}
                                                                                    </Badge>
                                                                                </div>

                                                                                <div className="space-y-2 mb-4">
                                                                                    <div className="flex justify-between text-sm">
                                                                                        <span>
                                                                                            Approval
                                                                                            Progress
                                                                                        </span>
                                                                                        <span>
                                                                                            {
                                                                                                proposal.approvals.filter(
                                                                                                    (
                                                                                                        a,
                                                                                                    ) =>
                                                                                                        a.approved ===
                                                                                                        true,
                                                                                                )
                                                                                                    .length
                                                                                            }{" "}
                                                                                            of{" "}
                                                                                            {
                                                                                                proposal.requiredApprovals
                                                                                            }
                                                                                        </span>
                                                                                    </div>
                                                                                    <div className="w-full bg-gray-200 rounded-full h-2">
                                                                                        <div
                                                                                            className="bg-blue-600 h-2 rounded-full transition-all duration-300"
                                                                                            style={{
                                                                                                width: `${(proposal.approvals.filter((a) => a.approved === true).length / proposal.requiredApprovals) * 100}%`,
                                                                                            }}
                                                                                        />
                                                                                    </div>
                                                                                </div>

                                                                                {proposal.status ===
                                                                                    "pending" &&
                                                                                    proposal.approvals.find(
                                                                                        (
                                                                                            a,
                                                                                        ) =>
                                                                                            a.userId ===
                                                                                            currentUser?.id,
                                                                                    )
                                                                                        ?.approved ===
                                                                                        null && (
                                                                                        <div className="flex space-x-2">
                                                                                            <Button
                                                                                                size="sm"
                                                                                                onClick={() =>
                                                                                                    handleMemberApproval(
                                                                                                        proposal.id,
                                                                                                        true,
                                                                                                    )
                                                                                                }
                                                                                                disabled={
                                                                                                    loading
                                                                                                }
                                                                                            >
                                                                                                <CheckCircle className="mr-1 h-3 w-3" />{" "}
                                                                                                Approve
                                                                                            </Button>
                                                                                            <Button
                                                                                                size="sm"
                                                                                                variant="outline"
                                                                                                onClick={() =>
                                                                                                    handleMemberApproval(
                                                                                                        proposal.id,
                                                                                                        false,
                                                                                                    )
                                                                                                }
                                                                                                disabled={
                                                                                                    loading
                                                                                                }
                                                                                            >
                                                                                                <AlertCircle className="mr-1 h-3 w-3" />{" "}
                                                                                                Reject
                                                                                            </Button>
                                                                                        </div>
                                                                                    )}
                                                                            </CardContent>
                                                                        </Card>
                                                                    ),
                                                                )}
                                                            </div>
                                                        </div>
                                                    )}
                                                </CardContent>
                                            </Card>
                                        </TabsContent>
                                    </Tabs>
                                </div>
                            )}
                    </div>
                </div>
            </div>

            {/* Approvals Dialog */}
            <Dialog open={approvalsOpen} onOpenChange={setApprovalsOpen}>
                <DialogContent className="sm:max-w-[700px] max-h-[80vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>Action Required</DialogTitle>
                        <DialogDescription>
                            Review and approve pending requests from your
                            organization
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-6">
                        {/* Member Approval Requests */}
                        {getPendingMemberApprovals().length > 0 && (
                            <div>
                                <h3 className="text-lg font-medium mb-4">
                                    Member Approval Requests
                                </h3>
                                <div className="space-y-4">
                                    {getPendingMemberApprovals().map(
                                        (proposal) => (
                                            <div
                                                key={proposal.id}
                                                className="border rounded-lg p-4 space-y-3"
                                            >
                                                <div className="flex items-start justify-between">
                                                    <div>
                                                        <h4 className="font-medium">
                                                            New Member:{" "}
                                                            {proposal.email}
                                                        </h4>
                                                        <p className="text-sm text-gray-600">
                                                            Role:{" "}
                                                            {proposal.role} •
                                                            Requested by{" "}
                                                            {
                                                                proposal.requestedBy
                                                            }
                                                        </p>
                                                        <p className="text-sm text-gray-500">
                                                            {
                                                                (
                                                                    proposal.approvals ||
                                                                    []
                                                                ).filter(
                                                                    (a) =>
                                                                        a.approved ===
                                                                        true,
                                                                ).length
                                                            }{" "}
                                                            of{" "}
                                                            {
                                                                proposal.requiredApprovals
                                                            }{" "}
                                                            approvals received
                                                        </p>
                                                    </div>
                                                    <Badge variant="outline">
                                                        Member Request
                                                    </Badge>
                                                </div>

                                                <div className="flex space-x-2">
                                                    <Button
                                                        size="sm"
                                                        onClick={() =>
                                                            handleMemberApproval(
                                                                proposal.id,
                                                                true,
                                                            )
                                                        }
                                                        disabled={loading}
                                                    >
                                                        <CheckCircle className="mr-1 h-3 w-3" />
                                                        Approve Member
                                                    </Button>
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() =>
                                                            handleMemberApproval(
                                                                proposal.id,
                                                                false,
                                                            )
                                                        }
                                                        disabled={loading}
                                                    >
                                                        <AlertCircle className="mr-1 h-3 w-3" />
                                                        Reject Member
                                                    </Button>
                                                    <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        onClick={() => {
                                                            toast.info(
                                                                `Member Details:\nName: ${proposal.name}\nEmail: ${proposal.email}\nRole: ${proposal.role}\nRequested by: ${proposal.requestedBy}`,
                                                            );
                                                        }}
                                                    >
                                                        <Eye className="mr-1 h-3 w-3" />
                                                        View Details
                                                    </Button>
                                                </div>
                                            </div>
                                        ),
                                    )}
                                </div>
                            </div>
                        )}

                        {getPendingMemberApprovals().length === 0 && (
                            <div className="text-center py-8 text-gray-500">
                                <CheckCircle className="mx-auto h-12 w-12 text-gray-300 mb-4" />
                                <p>No pending approvals</p>
                            </div>
                        )}
                    </div>
                </DialogContent>
            </Dialog>

            {/* Document Approvals Dialog */}
            <Dialog open={docApprovalsOpen} onOpenChange={setDocApprovalsOpen}>
                <DialogContent className="sm:max-w-[700px] max-h-[80vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>Document Approval Requests</DialogTitle>
                        <DialogDescription>
                            Review and approve pending documents from your
                            organization.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-6">
                        {getPendingDocumentApprovals().length > 0 ? (
                            <div>
                                <h3 className="text-lg font-medium mb-4">
                                    Documents Awaiting Your Approval
                                </h3>
                                <div className="space-y-4">
                                    {getPendingDocumentApprovals().map(
                                        (doc) => (
                                            <div
                                                key={doc.id}
                                                className="border rounded-lg p-4 space-y-3"
                                            >
                                                <div className="flex items-start justify-between">
                                                    <div>
                                                        <h4 className="font-medium">
                                                            {doc.name}
                                                        </h4>
                                                        <p className="text-sm text-gray-600">
                                                            Workspace:{" "}
                                                            {doc.workspace} •
                                                            Uploaded by{" "}
                                                            {doc.uploadedBy}
                                                        </p>
                                                        <p className="text-sm text-gray-500">
                                                            {
                                                                (
                                                                    doc.approvals ||
                                                                    []
                                                                ).filter(
                                                                    (a) =>
                                                                        a.approved,
                                                                ).length
                                                            }{" "}
                                                            of{" "}
                                                            {
                                                                doc.requiredApprovals
                                                            }{" "}
                                                            approvals received
                                                        </p>
                                                    </div>
                                                    <Badge variant="outline">
                                                        Document Request
                                                    </Badge>
                                                </div>

                                                <div className="flex space-x-2">
                                                    <Button
                                                        size="sm"
                                                        onClick={() =>
                                                            handleDocumentApproval(
                                                                doc.id,
                                                                true,
                                                            )
                                                        }
                                                        disabled={loading}
                                                    >
                                                        <CheckCircle className="mr-1 h-3 w-3" />
                                                        Approve
                                                    </Button>
                                                    <Button
                                                        size="sm"
                                                        variant="destructive"
                                                        onClick={() =>
                                                            handleDocumentApproval(
                                                                doc.id,
                                                                false,
                                                            )
                                                        }
                                                        disabled={loading}
                                                    >
                                                        <AlertCircle className="mr-1 h-3 w-3" />
                                                        Decline
                                                    </Button>
                                                </div>
                                            </div>
                                        ),
                                    )}
                                </div>
                            </div>
                        ) : (
                            <div className="text-center py-8 text-gray-500">
                                <CheckCircle className="mx-auto h-12 w-12 text-gray-300 mb-4" />
                                <p>
                                    No documents are currently awaiting your
                                    approval.
                                </p>
                            </div>
                        )}
                    </div>
                </DialogContent>
            </Dialog>
            <Dialog
                open={!!viewingDoc}
                onOpenChange={(open) => !open && setViewingDoc(null)}
            >
                <DialogContent className="max-w-6xl h-[90vh] flex flex-col p-0">
                    <DialogHeader className="px-6 py-4 border-b">
                        <DialogTitle>{viewingDoc?.name}</DialogTitle>
                        <DialogDescription>Document Preview</DialogDescription>
                    </DialogHeader>
                    <div className="flex-1 w-full h-full bg-gray-100 overflow-hidden rounded-b-lg">
                        {viewingDoc && (
                            <iframe
                                src={viewingDoc.url}
                                className="w-full h-full border-0"
                                title="Document Preview"
                            />
                        )}
                    </div>
                </DialogContent>
            </Dialog>
            {/* Audit Trail Dialog */}
            <Dialog open={auditOpen} onOpenChange={setAuditOpen}>
                <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2">
                            <Shield className="h-5 w-5 text-blue-600" />
                            Blockchain Audit Trail
                        </DialogTitle>
                        <DialogDescription>
                            Forensic history for:{" "}
                            <span className="font-semibold text-foreground">
                                {selectedAuditDoc?.name}
                            </span>
                        </DialogDescription>
                    </DialogHeader>

                    <div className="relative border-l-2 border-gray-200 ml-4 my-4 space-y-8">
                        {auditTrail.length === 0 ? (
                            <div className="pl-6 text-gray-500 italic">
                                Loading ledger history...
                            </div>
                        ) : (
                            auditTrail
                                // Deduplicate by transaction ID just in case
                                .filter(
                                    (entry, index, self) =>
                                        index ===
                                        self.findIndex(
                                            (t) => t.txId === entry.txId,
                                        ),
                                )
                                .map((entry, index) => (
                                    <div key={index} className="relative pl-6">
                                        {/* Timeline Dot */}
                                        <div className="absolute -left-[9px] top-0 h-4 w-4 rounded-full bg-blue-600 border-4 border-white shadow-sm"></div>

                                        <div className="flex flex-col gap-1">
                                            <span className="text-sm font-bold text-gray-900">
                                                Transaction ID:{" "}
                                                <span className="font-mono text-xs font-normal text-gray-500">
                                                    {entry.txId}
                                                </span>
                                            </span>
                                            <span className="text-xs text-gray-500 mb-2">
                                                {new Date(
                                                    entry.timestamp,
                                                ).toLocaleString()}
                                            </span>

                                            {/* State Snapshot */}
                                            <div className="bg-gray-50 p-3 rounded-md border text-sm">
                                                <div className="grid grid-cols-2 gap-2">
                                                    <div>
                                                        <span className="font-semibold">
                                                            Status:
                                                        </span>{" "}
                                                        {entry.data.Status}
                                                    </div>
                                                    <div>
                                                        <span className="font-semibold">
                                                            User:
                                                        </span>{" "}
                                                        {entry.data.Owner ||
                                                            entry.data
                                                                .proposer ||
                                                            entry.data
                                                                .finalApprover ||
                                                            entry.data
                                                                .rejecter ||
                                                            "System"}
                                                    </div>

                                                    {/* --- NEW SECTION: Parent/Version Link --- */}
                                                    {entry.data.parentId && (
                                                        <div className="col-span-2 mt-2 p-3 bg-blue-50 border border-blue-100 rounded text-xs">
                                                            <div className="font-semibold text-blue-700 flex items-center gap-1">
                                                                🔗 Linked
                                                                Version
                                                            </div>
                                                            <div className="text-blue-600 mt-1">
                                                                This document is
                                                                an update to a
                                                                previous
                                                                version.
                                                                <br />
                                                                <span className="font-mono mt-1 block">
                                                                    Parent ID:{" "}
                                                                    {
                                                                        entry
                                                                            .data
                                                                            .parentId
                                                                    }
                                                                </span>
                                                            </div>
                                                        </div>
                                                    )}

                                                    {/* ---------------------------------------- */}

                                                    <div className="col-span-2 mt-2">
                                                        <span className="font-semibold">
                                                            Signers (Approvers):
                                                        </span>
                                                        <div className="flex gap-1 mt-1 flex-wrap">
                                                            {entry.data
                                                                .ActualApprovers &&
                                                            entry.data
                                                                .ActualApprovers
                                                                .length > 0 ? (
                                                                entry.data.ActualApprovers.map(
                                                                    (
                                                                        approver: string,
                                                                    ) => (
                                                                        <Badge
                                                                            key={
                                                                                approver
                                                                            }
                                                                            variant="secondary"
                                                                            className="text-xs"
                                                                        >
                                                                            {
                                                                                approver
                                                                            }
                                                                        </Badge>
                                                                    ),
                                                                )
                                                            ) : (
                                                                <span className="text-gray-400 text-xs">
                                                                    None
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>

                                                    {entry.data.Status ===
                                                        "DOCUMENT_REJECTED" && (
                                                        <div className="col-span-2 mt-2">
                                                            <h4 className="font-semibold text-red-700">
                                                                Rejected By
                                                            </h4>
                                                            <p>
                                                                {entry.data
                                                                    .rejecter ||
                                                                    "Unknown"}
                                                            </p>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                ))
                        )}
                    </div>
                </DialogContent>
            </Dialog>
            {/* Update Document Dialog */}
            <Dialog open={updateDocOpen} onOpenChange={setUpdateDocOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            Update Document: {docToUpdate?.name}
                        </DialogTitle>
                        <DialogDescription>
                            Upload a new version. This will require team
                            approval. Once approved, the old version will be
                            archived.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-4">
                        <div
                            className="border-2 border-dashed rounded-lg p-8 text-center hover:bg-gray-50 transition-colors cursor-pointer"
                            onClick={() => fileInputRef.current?.click()}
                        >
                            <Upload className="mx-auto h-12 w-12 text-gray-400 mb-4" />
                            <p className="text-sm text-gray-600">
                                Click to select new version
                            </p>
                        </div>

                        {/* Hidden Input reused from main upload */}
                        <input
                            type="file"
                            ref={fileInputRef}
                            className="hidden"
                            onChange={async (e) => {
                                if (e.target.files?.[0] && docToUpdate) {
                                    const file = e.target.files[0];
                                    setLoading(true);

                                    const formData = new FormData();
                                    formData.append("file", file);
                                    formData.append(
                                        "workspace",
                                        docToUpdate.workspace,
                                    );
                                    formData.append("parentId", docToUpdate.id); // <--- KEY: Link to parent

                                    try {
                                        const token =
                                            localStorage.getItem("token");
                                        const response = await fetch(
                                            `${API_BASE_URL}/documents/propose`,
                                            {
                                                method: "POST",
                                                body: formData,
                                                headers: {
                                                    Authorization: `Bearer ${token}`,
                                                },
                                            },
                                        );

                                        if (response.ok) {
                                            toast.success(
                                                "New version proposed successfully!",
                                            );
                                            setUpdateDocOpen(false);
                                            loadDocuments();
                                        } else {
                                            throw new Error("Update failed");
                                        }
                                    } catch (err) {
                                        console.error(err);
                                        toast.error("Failed to upload update.");
                                    } finally {
                                        setLoading(false);
                                    }
                                }
                            }}
                        />
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}
