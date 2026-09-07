# SecureShare Threat Model

## Executive Summary

SecureShare is designed to provide secure document sharing with forensic watermarking, access control, and deep analytics. This document outlines what the system **prevents**, **deters**, **detects**, and what is **impossible** to prevent.

**Last Updated:** 2024  
**Version:** 1.0

---

## Security Guarantees

### ✅ **PREVENTED** (Technical Enforcement)

#### Android Platform
1. **Screenshots** - Blocked via `FLAG_SECURE`
   - Screenshots show black screen
   - System-level enforcement, cannot be bypassed by apps
   - **Limitation:** Rooted devices may bypass (detected and logged)

2. **Screen Recording** - Blocked via `FLAG_SECURE`
   - Screen recordings show black screen
   - Works for system screen recorder and third-party apps

3. **App Preview Capture** - Blocked via `FLAG_SECURE`
   - Recent apps preview shows black screen
   - Task switcher cannot capture content

4. **OS-Level Sharing** - Prevented
   - Documents never exposed to file system
   - No "Open With" functionality
   - No system share sheet access

#### iOS Platform
1. **Screenshot Detection** - Detected and logged
   - Native notification when screenshot taken
   - Content immediately blurred (if implemented)
   - Owner notified
   - **Note:** iOS cannot prevent screenshots, only detect them

2. **Screen Recording Detection** - Detected and logged
   - Native notification when recording starts
   - Owner notified
   - **Note:** iOS cannot prevent recording, only detect it

#### Cross-Platform
1. **Text Selection** - Disabled in secure viewer
   - Users cannot select and copy text
   - Long-press context menu blocked

2. **Clipboard Access** - Monitored and blocked
   - Clipboard changes detected
   - Previous content restored
   - Event logged

3. **Unauthorized Access** - Prevented
   - Access grants validated server-side
   - Expired grants automatically blocked
   - Revoked access immediately enforced
   - Token validation on every view

---

### ⚠️ **DETERRED** (Psychological/Attribution)

1. **Camera Capture**
   - **Visible Watermark:** Floating watermark with recipient email, timestamp, and "SecureShare"
   - **Behavior:** Moves randomly every 3-7 seconds, appears in corners and center
   - **Purpose:** Ensures any photo contains attribution
   - **Effectiveness:** High deterrence, makes cropping difficult

2. **Content Re-sharing & Camera Capture**
   - **Dynamic Visible Forensic Watermark:** Render-time multi-tile and floating pill overlay displaying recipient email, timestamp, and unique tracking code
   - **Payload:** Document UUID, recipient email, timestamp, device tracking hash
   - **Lossless Quality:** Documents and images are never degraded or altered in storage
   - **Purpose:** Guaranteed attribution on any screenshot or external camera capture
   - **Reliable layers:** The visible per-recipient dynamic overlay and the owner-signed server provenance registry are the dependable attribution mechanisms.

3. **Cropping/Editing**
   - Dynamic visible watermark appears diagonally tiled across the entire document
   - Floating pill repositions dynamically to deter targeted crop attempts

---

### 📊 **DETECTED** (Logged and Reported)

1. **Screenshot Attempts**
   - Android: Blocked, event logged
   - iOS: Detected, event logged, owner notified

2. **Screen Recording Attempts**
   - Android: Blocked, event logged
   - iOS: Detected, event logged, owner notified

3. **Copy Attempts**
   - Clipboard monitoring detects changes
   - Event logged with timestamp and recipient

4. **App Backgrounding During View**
   - Detected when app goes to background
   - Event logged (may indicate screenshot on some devices)

5. **Access Denials**
   - Expired grant attempts logged
   - Revoked access attempts logged
   - Failed token validation logged

6. **View Analytics**
   - First open time
   - Last open time
   - Total view time
   - Session count
   - View duration per session
   - Device information

---

### ❌ **IMPOSSIBLE** (Physical/Technical Limitations)

1. **External Camera Capture**
   - **Reality:** Cannot prevent someone from using another device to photograph the screen
   - **Mitigation:** Visible watermark ensures attribution in photo
   - **Honesty:** We explicitly state this limitation

2. **Manual Retyping**
   - **Reality:** Cannot prevent someone from manually retyping content
   - **Mitigation:** Watermarking makes this time-consuming, analytics show viewing patterns
   - **Honesty:** We acknowledge this limitation

3. **Rooted/Jailbroken Devices**
   - **Reality:** Compromised devices can bypass security measures
   - **Mitigation:** Device security checks detect and log compromised devices
   - **Response:** Access may be restricted or flagged for review

4. **Memory Dumps**
   - **Reality:** Advanced attackers with root/jailbreak can dump memory
   - **Mitigation:** Content encrypted in memory, but decrypted during viewing
   - **Response:** Detected devices logged, access may be restricted

5. **Network Interception**
   - **Reality:** Encrypted content transmitted, but keys managed server-side
   - **Mitigation:** TLS encryption, client-side encryption before upload
   - **Limitation:** Server has access to encrypted blobs (but not keys without user auth)

6. **Server Compromise**
   - **Reality:** If server is compromised, encrypted blobs accessible
   - **Mitigation:** Client-side encryption means server cannot decrypt without keys
   - **Limitation:** Keys stored server-side (encrypted by owner's key in production)

---

## Threat Scenarios

### Scenario 1: Recipient Takes Screenshot

**Android:**
- ✅ Screenshot blocked (black screen)
- ✅ Event logged
- ✅ Owner notified

**iOS:**
- ⚠️ Screenshot taken (cannot prevent)
- ✅ Event detected and logged
- ✅ Owner notified
- ✅ Visible watermark in screenshot (if taken)

**Mitigation:** Visible watermark ensures attribution even if screenshot succeeds.

---

### Scenario 2: Recipient Uses Another Phone to Photograph Screen

**Reality:**
- ❌ Cannot prevent external physical cameras
- ✅ High-contrast visible watermark appears in any photo
- ✅ Live viewing session telemetry records exact duration and open method
- ✅ Device tracking code and recipient email identified

**Mitigation:** Attribution via dynamic visible watermark, deterrence via tiled overlay

---

### Scenario 3: Recipient Copies Content

**Prevention:**
- ✅ Text selection disabled
- ✅ Clipboard monitoring active
- ✅ Copy attempts blocked and logged

**Limitation:**
- ⚠️ Manual retyping cannot be prevented
- ✅ Analytics show viewing patterns (suspicious if content retyped)

---

### Scenario 4: Recipient Shares Document

**Prevention:**
- ✅ Document never exposed to file system
- ✅ No "Open With" or share sheet access
- ✅ OS-level sharing blocked

**Limitation:**
- ⚠️ Screenshot/camera capture still possible
- ✅ Watermarking provides attribution

---

### Scenario 5: Access Grant Expired/Revoked

**Enforcement:**
- ✅ Server-side validation on every view
- ✅ Expired grants automatically blocked
- ✅ Revoked access immediately enforced
- ✅ Attempts logged

**Effectiveness:** 100% - server-side enforcement cannot be bypassed

---

### Scenario 6: Compromised Device (Rooted/Jailbroken)

**Detection:**
- ✅ Device security checks detect compromise
- ✅ Event logged
- ✅ Access may be restricted

**Limitation:**
- ⚠️ Compromised devices can bypass client-side protections
- ✅ Server-side access control still enforced
- ✅ Watermarking still effective

---

## Security Claims (App Store Safe)

### ✅ **What We Can Claim:**

1. "Encrypted document sharing with access control"
2. "Dynamic forensic watermarking for attribution"
3. "Screen capture protection on Android"
4. "Screen capture detection on iOS"
5. "Deep viewing session telemetry (exact seconds viewed, access method, device platform)"
6. "Zero-trust architecture with server-side validation"

### ❌ **What We CANNOT Claim:**

1. ❌ "100% screenshot prevention" (iOS limitation)
2. ❌ "Undetectable invisible watermark in degraded files" (we keep original files lossless)
3. ❌ "Military-grade encryption" (use "AES-256 encryption")
4. ❌ "Impossible to leak" (physical limitations)
5. ❌ "Complete protection" (be specific about what's protected)

### ✅ **Recommended Wording:**

> "SecureShare uses multiple layers of protection including AES-256 encryption, access control, dynamic forensic watermarking, and screen capture protection (Android). While no system can prevent all forms of content extraction, SecureShare provides strong deterrence and attribution capabilities. Screen capture is blocked on Android and detected on iOS. Dynamic forensic watermarks survive screenshots and camera captures, enabling immediate attribution if content leaks."

---

## Security Architecture

### Encryption
- **Algorithm:** AES-256-GCM
- **Key Management:** Document keys encrypted and stored server-side
- **Client-Side:** Encryption/decryption happens on device
- **Transit:** TLS 1.3

### Access Control
- **Model:** Zero-trust, recipient-bound access grants
- **Validation:** Server-side on every view
- **Enforcement:** Immediate (expiry, revocation)
- **Storage:** Supabase Row Level Security (RLS)

### Watermarking
1. **Visible overlay (deterministic & resilient):** Floating and tiled per-recipient
   overlay (email + timestamp + unique tracking ID) rendered dynamically on every view.
   Always present in any screenshot or external camera capture.
2. **Server provenance registry (authoritative):** At share time the owner
   registers a SHA-256 hash of each recipient's watermark payload in an
   append-only, RLS-protected registry, **signed with the owner's RSA private
   key**. Verification (`verify_watermark_payload`) is non-repudiable: only the
   owner could have produced the signature, and recipients cannot forge or
   rewrite registry entries.
3. **Lossless document delivery:** File bytes are never corrupted, altered, or
   compressed in transit, guaranteeing pristine document rendering.

- **Payload:** Document UUID, recipient email, timestamp, device tracking code
- **Integrity:** Owner RSA-2048 signature (cryptographically non-repudiable).

### Analytics
- **Collection:** Client-side, batched
- **Storage:** Server-side, immutable
- **Privacy:** No PII beyond email (required for access)

---

## Compliance Notes

### GDPR
- User data stored securely
- Analytics anonymized where possible
- Users can request data deletion

### App Store Guidelines
- No false security claims
- Honest about limitations
- Clear about what's protected vs detected

---

## Updates and Maintenance

This threat model should be reviewed:
- After major security updates
- When new features are added
- Annually as part of security audit
- When new threats are identified

---

**Document Status:** Active  
**Next Review:** After production launch + 3 months
