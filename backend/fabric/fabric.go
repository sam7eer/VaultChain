package fabric

import (
	"crypto/ecdsa"
	"crypto/x509"
	"encoding/pem"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/hyperledger/fabric-gateway/pkg/client"
	"github.com/hyperledger/fabric-gateway/pkg/identity"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials"
)

var (
	Gw       *client.Gateway
	grpcConn *grpc.ClientConn // Keep track of the connection to close it later
)

// InitFabric establishes the connection
func InitFabric() error {
	os.Setenv("DISCOVERY_AS_LOCALHOST", "true")

	id, err := loadIdentity()
	if err != nil {
		return fmt.Errorf("failed to load identity: %w", err)
	}

	sign, err := loadSigner()
	if err != nil {
		return fmt.Errorf("failed to load signer: %w", err)
	}

	tlsCert, err := loadTLSCertificate()
	if err != nil {
		return fmt.Errorf("failed to load TLS certificate: %w", err)
	}

	tlsCredentials := credentials.NewClientTLSFromCert(tlsCert, "peer0.org1.example.com")

	log.Println("Connecting to Fabric peer at localhost:7051...")

	// Close existing connection if any
	if grpcConn != nil {
		grpcConn.Close()
	}

	grpcConn, err = grpc.Dial(
		"localhost:7051",
		grpc.WithTransportCredentials(tlsCredentials),
		grpc.WithBlock(),
		grpc.WithTimeout(5*time.Second),
	)
	if err != nil {
		return fmt.Errorf("failed to dial peer: %w", err)
	}

	log.Println("Creating Fabric Gateway connection...")
	Gw, err = client.Connect(
		id,
		client.WithSign(sign),
		client.WithClientConnection(grpcConn),
		client.WithEvaluateTimeout(3*time.Second),
		client.WithEndorseTimeout(3*time.Second),
		client.WithSubmitTimeout(30*time.Second),
		client.WithCommitStatusTimeout(1*time.Minute),
	)
	if err != nil {
		grpcConn.Close()
		return fmt.Errorf("failed to connect gateway: %w", err)
	}

	log.Println("Fabric Gateway initialized successfully!")
	return nil
}

// Reconnect forces a fresh connection (Call this on network errors)
func Reconnect() {
	log.Println("⚠️ Detecting Network Failure. Restarting Fabric Connection...")
	if err := InitFabric(); err != nil {
		log.Printf("❌ Reconnect failed: %v", err)
	} else {
		log.Println("✅ Reconnect successful!")
	}
}

// Load TLS certificate for peer connection
func loadTLSCertificate() (*x509.CertPool, error) {
	tlsCertPath := filepath.Join(
		os.Getenv("CRED_PATH"),
		"peerOrganizations/org1.example.com/peers/peer0.org1.example.com/tls/ca.crt",
	)

	tlsCertPEM, err := os.ReadFile(tlsCertPath)
	if err != nil {
		return nil, fmt.Errorf("failed to read TLS cert: %w", err)
	}

	certPool := x509.NewCertPool()
	if !certPool.AppendCertsFromPEM(tlsCertPEM) {
		return nil, fmt.Errorf("failed to add TLS cert to pool")
	}

	return certPool, nil
}

// Parse PEM cert to *x509.Certificate
// UPDATED: Now scans the directory instead of looking for a hardcoded filename
func loadIdentity() (identity.Identity, error) {
	certDir := filepath.Join(
		os.Getenv("CRED_PATH"),
		"peerOrganizations/org1.example.com/users/Admin@org1.example.com/msp/signcerts",
	)

	// Read the directory to find the certificate file (cert.pem or Admin@...pem)
	entries, err := os.ReadDir(certDir)
	if err != nil {
		return nil, fmt.Errorf("failed to read signcerts directory: %w", err)
	}
	if len(entries) == 0 {
		return nil, fmt.Errorf("no certificate found in signcerts directory")
	}

	// Use the first file found
	certPath := filepath.Join(certDir, entries[0].Name())
	certPEM, err := os.ReadFile(certPath)
	if err != nil {
		return nil, fmt.Errorf("failed to read certificate: %w", err)
	}

	block, _ := pem.Decode(certPEM)
	if block == nil {
		return nil, fmt.Errorf("failed to decode PEM certificate")
	}

	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return nil, fmt.Errorf("failed to parse certificate: %w", err)
	}

	return identity.NewX509Identity("Org1MSP", cert)
}

// Load and parse private key for signing
func loadSigner() (identity.Sign, error) {
	keyDir := filepath.Join(
		os.Getenv("CRED_PATH"),
		"peerOrganizations/org1.example.com/users/Admin@org1.example.com/msp/keystore",
	)
	entries, err := os.ReadDir(keyDir)
	if err != nil {
		return nil, fmt.Errorf("failed to read keystore: %w", err)
	}
	if len(entries) == 0 {
		return nil, fmt.Errorf("no private key found in keystore")
	}

	keyPath := filepath.Join(keyDir, entries[0].Name())
	keyPEM, err := os.ReadFile(keyPath)
	if err != nil {
		return nil, fmt.Errorf("failed to read private key: %w", err)
	}

	block, _ := pem.Decode(keyPEM)
	if block == nil {
		return nil, fmt.Errorf("failed to decode PEM private key")
	}

	privateKey, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		privateKey, err = x509.ParseECPrivateKey(block.Bytes)
		if err != nil {
			return nil, fmt.Errorf("failed to parse private key: %w", err)
		}
	}

	ecdsaKey, ok := privateKey.(*ecdsa.PrivateKey)
	if !ok {
		return nil, fmt.Errorf("private key is not ECDSA")
	}

	return identity.NewPrivateKeySign(ecdsaKey)
}

func Close() {
	if Gw != nil {
		log.Println("Closing Fabric Gateway...")
		Gw.Close()
	}
	if grpcConn != nil {
		grpcConn.Close()
	}
}
