Official UIDAI Offline/Secure QR Public X.509 Certificates Directory
===================================================================
To enable real cryptographic RSA-SHA256 verification of Aadhaar Secure QR Codes:
1. Download the official UIDAI Offline e-KYC / Secure QR public key certificate (.cer or .pem) from https://uidai.gov.in or https://myaadhaar.uidai.gov.in
2. Place the .cer / .pem file(s) inside this folder (server/certs/uidai/) OR paste the PEM contents into UIDAI_PUBLIC_CERTS_PEM in your .env file.
3. Both DER-encoded .cer and PEM-encoded .cer/.pem files are loaded automatically.
