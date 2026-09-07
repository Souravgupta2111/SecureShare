import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Modal, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { v4 as uuidv4 } from 'uuid';
import AnimatedHeader from '../components/AnimatedHeader';
import SuccessAnimation from '../components/SuccessAnimation';
import { useAuth } from '../context/AuthContext';
import { FREE_DOC_LIMIT, FREE_MAX_FILE_SIZE_BYTES, PRO_MAX_FILE_SIZE_BYTES, usePurchases } from '../context/PurchasesContext';
import { createInvite, getMyDocumentCount, getProfile, getProfileByEmail, grantAccess, saveDocumentKey, storeWatermarkHash, uploadOnlineDocument } from '../lib/supabase';
import theme from '../theme';
import { checkFileSize, encryptData, encryptKey, generateInviteSecret, generateKey, importPrivateKey, importPublicKey, MAX_FILE_SIZE_BYTES, wrapKeyWithSecret } from '../utils/crypto';
import { getPrivateKeyPem } from '../utils/CryptoService';
import { generateDeviceHash } from '../utils/deviceSecurity';
import * as storage from '../utils/storage';
import * as watermark from '../utils/watermark';

// Max image size for compression (1MB in base64 is ~750KB decoded)
const MAX_IMAGE_SIZE = 1024 * 1024; // 1MB

// Max email length per RFC 5321
const MAX_EMAIL_LENGTH = 254;

// RFC 5322 compliant email regex (hoisted to prevent recreation)
const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

// Expiry Options
const EXPIRY_OPTIONS = [
    { label: '1 Hour', value: 3600000 },
    { label: '24 Hours', value: 86400000 },
    { label: '7 Days', value: 604800000 },
    { label: '30 Days', value: 2592000000 },
    { label: 'Custom', value: 'custom' },
];

const ShareScreen = ({ navigation }) => {
    const { user, isAuthenticated, profile, refreshProfile } = useAuth();
    const { isPro, presentPaywall } = usePurchases();
    const [currentProfile, setCurrentProfile] = useState(profile);
    const [selectedFile, setSelectedFile] = useState(null); // { uri, name, size, type, mimeType, base64? }

    // Update local profile when context profile changes
    useEffect(() => {
        setCurrentProfile(profile);
    }, [profile]);
    const [emailInput, setEmailInput] = useState('');
    const [recipients, setRecipients] = useState([]);
    const [expiryOption, setExpiryOption] = useState(EXPIRY_OPTIONS[1]); // Default 24h
    const [customDate, setCustomDate] = useState('');
    const [loading, setLoading] = useState(false);
    const [showSuccess, setShowSuccess] = useState(false);
    const [shareMode, setShareMode] = useState('online'); // Always online mode

    // Picker Modal
    const [pickerVisible, setPickerVisible] = useState(false);

    // Animations
    const focusAnim = useRef(new Animated.Value(0)).current;
    const fileCardOpacity = useRef(new Animated.Value(1)).current;

    // --- Handlers ---

    const handlePickFile = () => {
        setPickerVisible(true);
    };

    const processFileSelection = async (type) => {
        setPickerVisible(false);

        // Animate out
        Animated.timing(fileCardOpacity, { toValue: 0, duration: 200, useNativeDriver: true }).start(async () => {
            try {
                let result = null;
                let fileData = null;

                if (type === 'image') {
                    const res = await ImagePicker.launchImageLibraryAsync({
                        mediaTypes: ['images'],
                        quality: 1,
                        base64: true, // we need base64 for watermarking
                    });

                    if (!res.canceled && res.assets && res.assets.length > 0) {
                        let asset = res.assets[0];
                        const info = await FileSystem.getInfoAsync(asset.uri);

                        let base64Data = asset.base64;
                        let finalUri = asset.uri;
                        let finalSize = info.size || 0;

                        // NOTE: Image compression is intentionally disabled to
                        // preserve forensic watermark fidelity. The MAX_FILE_SIZE
                        // check below still guards against extremely large files.

                        fileData = {
                            uri: finalUri,
                            name: asset.fileName || `image_${Date.now()}.jpg`,
                            size: finalSize,
                            type: 'image',
                            mimeType: asset.mimeType || 'image/jpeg',
                            base64: base64Data
                        };
                    }
                } else {
                    const res = await DocumentPicker.getDocumentAsync({
                        type: ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain'],
                        copyToCacheDirectory: true,
                    });
                    // DocumentPicker result structure changed in recent versions
                    if (!res.canceled && res.assets && res.assets.length > 0) {
                        const asset = res.assets[0];
                        // Need to read base64
                        const b64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: 'base64' });

                        fileData = {
                            uri: asset.uri,
                            name: asset.name,
                            size: asset.size,
                            type: 'document',
                            mimeType: asset.mimeType,
                            base64: b64,
                            ext: asset.name.split('.').pop()
                        };
                    }
                }

                if (fileData) {
                    const maxAllowedBytes = isPro ? PRO_MAX_FILE_SIZE_BYTES : FREE_MAX_FILE_SIZE_BYTES;
                    if (fileData.size && fileData.size > maxAllowedBytes) {
                        if (!isPro && fileData.size <= PRO_MAX_FILE_SIZE_BYTES) {
                            Alert.alert(
                                'File Exceeds Free Limit (5 MB)',
                                'The Free plan supports files up to 5 MB. Upgrade to SecureShare Pro to upload and share files up to 50 MB.',
                                [
                                    { text: 'Cancel', style: 'cancel' },
                                    { text: 'View Pro Plans', onPress: () => presentPaywall() }
                                ]
                            );
                        } else {
                            const maxMb = Math.round(maxAllowedBytes / (1024 * 1024));
                            Alert.alert('File too large', `Please select a file under ${maxMb}MB.`);
                        }
                        return;
                    }
                    setSelectedFile(fileData);
                }
            } catch (e) {
                console.error('Pick error', e);
                Alert.alert("Error", "Could not select file");
            } finally {
                // Animate in
                Animated.timing(fileCardOpacity, { toValue: 1, duration: 200, useNativeDriver: true }).start();
            }
        });
    };

    const handleAddRecipient = () => {
        // Sanitize: trim, lowercase, remove leading/trailing special chars
        const email = emailInput
            .trim()
            .toLowerCase()
            .replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, ''); // Remove non-alphanumeric from start/end

        if (!email) return;

        // Enhanced validation with length check
        if (email.length > MAX_EMAIL_LENGTH) {
            Alert.alert("Invalid Email", "Email address is too long");
            return;
        }

        // Use hoisted EMAIL_REGEX for validation
        if (!EMAIL_REGEX.test(email)) {
            Alert.alert("Invalid Email", "Please enter a valid email address");
            return;
        }

        if (recipients.includes(email)) {
            setEmailInput('');
            return;
        }

        // Haptic feedback on add
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

        setRecipients([...recipients, email]);
        setEmailInput('');
    };

    const removeRecipient = (email) => {
        setRecipients(recipients.filter(r => r !== email));
    };

    const handleShare = async () => {
        // Auto-commit any pending email in emailInput if valid and not yet added
        let activeRecipients = [...recipients];
        if (emailInput.trim()) {
            const candidate = emailInput
                .trim()
                .toLowerCase()
                .replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '');
            if (candidate && EMAIL_REGEX.test(candidate) && !activeRecipients.includes(candidate)) {
                activeRecipients.push(candidate);
                setRecipients(activeRecipients);
                setEmailInput('');
            }
        }

        if (activeRecipients.length === 0) {
            Alert.alert('Recipient Required', 'Please enter at least one recipient email address.');
            return;
        }

        setLoading(true);

        try {
            // 1. Calculate Expiry
            let expiresAt = null;
            if (expiryOption.value !== 'custom') {
                expiresAt = new Date(Date.now() + expiryOption.value).toISOString();
            } else {
                // Parse custom date string "DD/MM/YYYY HH:MM"
                const [datePart, timePart] = customDate.split(' ');
                const [D, M, Y] = datePart.split('/');
                const [h, m] = timePart.split(':');
                const d = new Date(Y, M - 1, D, h, m);
                if (isNaN(d.getTime()) || d.getTime() <= Date.now()) {
                    Alert.alert("Invalid Date", "Please enter a future date in format DD/MM/YYYY HH:MM");
                    setLoading(false);
                    return;
                }
                expiresAt = d.toISOString();
            }

            if (shareMode === 'online' && isAuthenticated) {
                // --- ONLINE SHARING MODE ---
                // Free plan is limited to FREE_DOC_LIMIT (1) documents.
                if (!isPro) {
                    const { count } = await getMyDocumentCount(user.id);
                    if (count >= FREE_DOC_LIMIT) {
                        setLoading(false);
                        Alert.alert(
                            'Free Document Limit Reached',
                            'Your free plan includes 1 secure document. Upgrade to SecureShare Pro for unlimited document sharing, advanced analytics, and leak protection.',
                            [
                                { text: 'Maybe Later', style: 'cancel' },
                                { text: 'Upgrade to Pro', onPress: () => presentPaywall() }
                            ]
                        );
                        return;
                    }
                }

                // 1. Generate document UUID and device hash
                const documentUUID = uuidv4();
                const deviceHash = await generateDeviceHash();

                // 2. Generate encryption key (will also be used for HMAC)
                const key = await generateKey();

                // 2b. Load the owner's RSA private key so we can produce
                // NON-REPUDIABLE watermark signatures (only the owner can sign;
                // recipients cannot forge). Best-effort — falls back to the
                // legacy embedded HMAC if the key isn't available.
                let ownerPrivKey = null;
                try {
                    const ownerPrivPem = await getPrivateKeyPem();
                    if (ownerPrivPem) ownerPrivKey = await importPrivateKey(ownerPrivPem);
                } catch (keyErr) {
                    console.warn('[Share] Could not load owner key for watermark signing:', keyErr.message);
                }

                // 3. Create SIGNED watermark payload with HMAC signature
                // Format: documentUUID|email|timestamp|deviceHash|HMAC_SIGNATURE
                const signedWatermarkPayload = await watermark.createSignedWatermarkPayload(
                    documentUUID,
                    user.email,
                    deviceHash,
                    key
                );

                // 4. Preserve original, pristine document bytes (visible watermark rendered dynamically at view time)
                const watermarkedData = selectedFile.base64;

                // 5. Encrypt document content
                console.log('[Share] Encrypting data...');
                const encryptedData = await encryptData(watermarkedData, key);
                console.log('[Share] Encryption complete. Type:', encryptedData.constructor.name);

                const arrayBuffer = encryptedData instanceof Uint8Array ? encryptedData : new Uint8Array(encryptedData);
                const { data: docData, error: uploadError } = await uploadOnlineDocument({
                    id: documentUUID, // Align Supabase DB primary key with watermark payload
                    filename: selectedFile.name,
                    mime_type: selectedFile.mimeType,
                    size_bytes: selectedFile.size,
                    encryption_iv: 'aes-gcm-v1',
                    watermark_payload: signedWatermarkPayload
                }, arrayBuffer, user.id);

                if (uploadError) throw uploadError;

                // 6. Store watermark hash for forensic verification (Sender's Master Watermark)
                try {
                    const watermarkHash = await watermark.generateWatermarkHash(signedWatermarkPayload);
                    // NON-REPUDIABLE: sign the hash with the owner's private key when
                    // available; fall back to the embedded HMAC only as a last resort.
                    const masterSignature = ownerPrivKey
                        ? await watermark.signWatermarkHash(watermarkHash, ownerPrivKey)
                        : signedWatermarkPayload.split('|').pop();
                    const { error: hashError } = await storeWatermarkHash({
                        document_id: docData.id,
                        recipient_email: user.email,
                        watermark_hash: watermarkHash,
                        hmac_signature: masterSignature,
                        device_hash: deviceHash
                    });
                    if (hashError) console.warn('[Share] Failed to store master watermark hash:', hashError);
                } catch (hashExp) {
                    console.warn('[Share] Failed to compute/store master watermark hash:', hashExp);
                }

                // 7. Check owner has keys
                // SECURITY CRITICAL: Never store raw key - require public key
                const activeProfile = currentProfile || profile;
                if (!activeProfile?.public_key) {
                    // Keys should have been generated during signup
                    // If missing, redirect user to complete security setup
                    console.warn('[Share] Owner has no public key - security setup incomplete');
                    setLoading(false);
                    Alert.alert(
                        'Security Setup Required',
                        'Your encryption keys are not set up. Please complete the security setup to share documents securely.',
                        [
                            { text: 'Cancel', style: 'cancel' },
                            {
                                text: 'Setup Now',
                                onPress: () => navigation.navigate('Settings')
                            }
                        ]
                    );
                    return;
                }

                // Use the most up-to-date profile
                let finalProfile = currentProfile || profile;
                if (!finalProfile?.public_key) {
                    // Try to fetch fresh profile
                    const { data: freshProfile } = await getProfile(user.id);
                    finalProfile = freshProfile || finalProfile;
                }

                if (!finalProfile?.public_key) {
                    setLoading(false);
                    Alert.alert(
                        'Error',
                        'Public key not available. Please try again.',
                        [{ text: 'OK' }]
                    );
                    return;
                }

                const ownerPubKey = await importPublicKey(finalProfile.public_key);
                const ownerEncryptedKey = await encryptKey(key, ownerPubKey);
                const { error: ownerKeyError } = await saveDocumentKey(docData.id, ownerEncryptedKey, user.id);

                if (ownerKeyError) {
                    throw new Error(`Failed to save document key: ${ownerKeyError.message}`);
                }

                // 7. Create access grants and share keys for recipients
                const pendingRecipients = [];
                const failedRecipients = [];

                for (const recipientEmail of activeRecipients) {
                    try {
                        // 0) Register a PER-RECIPIENT forensic watermark record (owner-signed).
                        // This gives the registry a distinct, attributable entry per
                        // recipient so leak verification can name the exact recipient
                        // (rather than only the owner's master watermark).
                        try {
                            const recipientPayload = await watermark.createSignedWatermarkPayload(
                                documentUUID, recipientEmail, deviceHash, key
                            );
                            const recipientHash = await watermark.generateWatermarkHash(recipientPayload);
                            const recipientSignature = ownerPrivKey
                                ? await watermark.signWatermarkHash(recipientHash, ownerPrivKey)
                                : recipientPayload.split('|').pop();
                            await storeWatermarkHash({
                                document_id: docData.id,
                                recipient_email: recipientEmail,
                                watermark_hash: recipientHash,
                                hmac_signature: recipientSignature,
                                device_hash: deviceHash
                            });
                        } catch (regErr) {
                            console.warn(`[Share] Per-recipient watermark registry failed for ${recipientEmail}:`, regErr.message);
                        }

                        // a) Get Recipient Profile (for Public Key)
                        const { data: recipientProfile, error: profileError } = await getProfileByEmail(recipientEmail);

                        if (profileError || !recipientProfile) {
                            pendingRecipients.push(recipientEmail);
                            console.warn(`[Share] Recipient ${recipientEmail} not found. They need to register first.`);
                            continue;
                        }

                        if (!recipientProfile.public_key) {
                            pendingRecipients.push(recipientEmail);
                            console.warn(`[Share] Recipient ${recipientEmail} has no public key. They need to complete security setup.`);
                            // Still grant access so they can request key later
                            await grantAccess(docData.id, recipientEmail, user.id, deviceHash);
                            continue;
                        }

                        // b) Encrypt AES Key with Recipient's Public Key
                        console.log(`[Share] Encrypting key for ${recipientEmail}`);
                        const recipientPubKey = await importPublicKey(recipientProfile.public_key);
                        const recipientEncryptedKey = await encryptKey(key, recipientPubKey);

                        // c) Save Key for Recipient
                        const { error: keyError } = await saveDocumentKey(docData.id, recipientEncryptedKey, recipientProfile.id);
                        if (keyError) {
                            throw new Error(`Failed to save key: ${keyError.message}`);
                        }

                        // d) Grant Access
                        const { error: grantError } = await grantAccess(docData.id, recipientEmail, user.id, deviceHash);
                        if (grantError) {
                            throw new Error(`Failed to grant access: ${grantError.message}`);
                        }

                    } catch (recipientError) {
                        console.error(`[Share] Failed to process recipient ${recipientEmail}:`, recipientError);
                        failedRecipients.push({ email: recipientEmail, error: recipientError.message });
                    }
                }

                // 8. Success - show appropriate messages
                setLoading(false);

                // Create a universal, end-to-end-encrypted invite link. The document
                // key is wrapped with a random secret that lives ONLY inside the link
                // fragment (never sent to the server), so anyone who opens the link —
                // even someone not yet on SecureShare — can decrypt the document.
                let inviteLink = null;
                try {
                    const inviteSecret = await generateInviteSecret();
                    const wrappedKey = await wrapKeyWithSecret(key, inviteSecret);
                    const { data: invite, error: invErr } = await createInvite({
                        document_id: docData.id,
                        wrapped_key: wrappedKey,
                        recipient_email: activeRecipients[0] || null,
                    });
                    if (!invErr && invite?.token) {
                        inviteLink = `secureshare://invite?token=${invite.token}#k=${inviteSecret}`;
                    }
                } catch (linkErr) {
                    console.warn('[Share] Invite link creation failed:', linkErr.message);
                }
                const shareLink = () => {
                    if (inviteLink) {
                        Share.share({
                            message: `I've shared a secure document with you. Open it in SecureShare:\n\n${inviteLink}`,
                        }).catch(() => {});
                    }
                };

                // Show error if any recipients failed completely
                if (failedRecipients.length > 0) {
                    Alert.alert(
                        'Some Recipients Failed',
                        `Document shared, but these recipients encountered errors:\n\n${failedRecipients.map(r => `${r.email}: ${r.error}`).join('\n')}\n\nYou can try sharing again later.`,
                        [{
                            text: 'OK', onPress: () => {
                                if (pendingRecipients.length === 0 && failedRecipients.length < activeRecipients.length) {
                                    setShowSuccess(true);
                                }
                            }
                        }]
                    );
                }

                // Offer the universal secure link (covers registered users AND
                // anyone not yet on SecureShare).
                if (failedRecipients.length === 0) {
                    if (inviteLink) {
                        Alert.alert(
                            'Document Shared',
                            'Registered recipients will see it in “Shared with Me”. To share with anyone else — even people not on SecureShare yet — send them the secure link. Whoever opens it can decrypt the document.',
                            [
                                { text: 'Send Secure Link', onPress: () => { shareLink(); setShowSuccess(true); } },
                                { text: 'Done', style: 'cancel', onPress: () => setShowSuccess(true) },
                            ]
                        );
                    } else {
                        setShowSuccess(true);
                    }
                }
            } else {
                // --- LOCAL SHARING MODE ---
                // 2. Generate UUID
                const uuid = uuidv4();

                // 3. Watermark - create payload with recipient info
                const deviceHash = await generateDeviceHash();
                const key = await generateKey(); // Generate key for HMAC signature
                
                // For local sharing, create watermark per recipient (Signed)
                const recipientName = activeRecipients[0] || 'local';
                const watermarkPayload = await watermark.createSignedWatermarkPayload(
                    uuid, 
                    recipientName, 
                    deviceHash, 
                    key
                );

                // 3. Preserve original, pristine file bytes (visible watermark rendered at view time)
                const processedBase64 = selectedFile.base64;

                // 4. Construct Doc Object
                const doc = {
                    uuid,
                    filename: selectedFile.name,
                    fileType: selectedFile.type,
                    mimeType: selectedFile.mimeType,
                    fileSize: selectedFile.size,
                    recipients: activeRecipients.map(email => ({
                        email,
                        openedAt: null,
                        totalViewTime: 0,
                        openCount: 0
                    })),
                    sharedAt: Date.now(),
                    expiresAt: expiresAt ? new Date(expiresAt).getTime() : 0,
                    status: 'active',
                    watermarkedData: processedBase64,
                    originalData: selectedFile.base64,
                    securityEvents: []
                };

                // 5. Save locally
                await storage.saveDocument(doc);

                // 6. Success
                setLoading(false);
                setShowSuccess(true);
            }

        } catch (e) {
            console.error('Share error', e);
            setLoading(false);
            Alert.alert("Error", "Failed to share document: " + (e.message || "Unknown error"));
        }
    };

    const handleSuccessComplete = () => {
        try {
            setShowSuccess(false);

            navigation.navigate('Home');

            setSelectedFile(null);
            setRecipients([]);
            setExpiryOption(EXPIRY_OPTIONS[1]);
            setEmailInput('');
            setCustomDate('');
        } catch (error) {
            console.error('[ShareScreen] handleSuccessComplete error:', error);
            setShowSuccess(false);
            setSelectedFile(null);
            setRecipients([]);
        }
    };

    // Render Helpers
    const formatSize = (bytes) => {
        if (bytes < 1024) return bytes + ' B';
        if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
        return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    };

    const hasValidPendingEmail = emailInput.trim().length > 3 && EMAIL_REGEX.test(emailInput.trim().toLowerCase());
    const canShare = selectedFile && (recipients.length > 0 || hasValidPendingEmail) && (expiryOption.value !== 'custom' || customDate.length > 10);

    return (
        <View style={styles.container}>
            <AnimatedHeader title="Share Document" showBack={false} />

            <ScrollView contentContainerStyle={styles.scrollContent}>

                {/* Removed mode selector - always online */}

                {/* Section 1: Pickle */}
                <Text style={styles.sectionLabel}>SELECT FILE</Text>
                <Pressable onPress={handlePickFile}>
                    <Animated.View style={[
                        styles.fileCard,
                        !selectedFile && styles.fileCardEmpty,
                        { opacity: fileCardOpacity }
                    ]}>
                        {!selectedFile ? (
                            <>
                                <Ionicons name="cloud-upload-outline" size={36} color={theme.colors.accent.blue} />
                                <Text style={styles.fileCardText}>Tap to select file or image</Text>
                                <Text style={styles.fileCardSubtext}>PDF, DOCX, TXT, JPG, PNG</Text>
                            </>
                        ) : (
                            <View style={styles.filePreviewRow}>
                                <View style={styles.fileThumb}>
                                    {selectedFile.type === 'image' ? (
                                        // Note: Use base64 uri for preview
                                        // But Image component needs 'data:image/...' prefix
                                        <View style={styles.imagePlaceholder}>
                                            <Ionicons name="image" size={30} color={theme.colors.accent.blue} />
                                        </View>
                                        // Real implementation would render Image source={{ uri: selectedFile.uri }}
                                        // But let's stick to icon for simplicity or use uri if allowed
                                    ) : (
                                        <View style={styles.docIcon}>
                                            <Ionicons name="document-text" size={30} color="white" />
                                        </View>
                                    )}
                                </View>
                                <View style={{ flex: 1, marginLeft: 16 }}>
                                    <Text style={styles.fileName}>{selectedFile.name}</Text>
                                    <Text style={styles.fileSize}>{formatSize(selectedFile.size)}</Text>
                                </View>
                                <Pressable onPress={(e) => { e.stopPropagation(); setSelectedFile(null); }}>
                                    <Ionicons name="close" size={20} color={theme.colors.text.muted} />
                                </Pressable>
                            </View>
                        )}
                    </Animated.View>
                </Pressable>

                {/* Section 2: Recipients */}
                <Text style={styles.sectionLabel}>WHO CAN VIEW THIS?</Text>
                <View style={[styles.inputContainer, emailInput.length > 0 && styles.inputFocused]}>
                    <TextInput
                        style={styles.input}
                        placeholder="Enter email address"
                        placeholderTextColor={theme.colors.text.muted}
                        value={emailInput}
                        onChangeText={setEmailInput}
                        keyboardType="email-address"
                        autoCapitalize="none"
                        onSubmitEditing={handleAddRecipient}
                    />
                    {emailInput.length > 0 && (
                        <Pressable onPress={handleAddRecipient} style={styles.plusBtn}>
                            <Ionicons name="add" size={20} color="white" />
                        </Pressable>
                    )}
                </View>
                {emailInput.trim().length > 0 && !recipients.includes(emailInput.trim().toLowerCase()) && (
                    <Text style={styles.inputHint}>Press Return or tap + to add recipient</Text>
                )}
                <View style={styles.chipContainer}>
                    {recipients.map(email => (
                        <View key={email} style={styles.chip}>
                            <Text style={styles.chipText}>{email}</Text>
                            <Pressable onPress={() => removeRecipient(email)}>
                                <Ionicons name="close-circle" size={16} color={theme.colors.text.muted} />
                            </Pressable>
                        </View>
                    ))}
                </View>

                {/* Section 3: Expiry */}
                <Text style={styles.sectionLabel}>WHEN SHOULD ACCESS EXPIRE?</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.pillRow}>
                    {EXPIRY_OPTIONS.map((opt) => {
                        const isSelected = expiryOption.label === opt.label;
                        return (
                            <Pressable
                                key={opt.label}
                                onPress={() => setExpiryOption(opt)}
                                style={[styles.expiryPill, isSelected && styles.expiryPillActive]}
                            >
                                <Text style={[styles.expiryText, isSelected && styles.expiryTextActive]}>
                                    {opt.label}
                                </Text>
                            </Pressable>
                        );
                    })}
                </ScrollView>

                {expiryOption.value === 'custom' && (
                    <View style={styles.customDateContainer}>
                        <TextInput
                            style={styles.input}
                            placeholder="DD/MM/YYYY HH:MM"
                            placeholderTextColor={theme.colors.text.muted}
                            value={customDate}
                            onChangeText={setCustomDate}
                        />
                    </View>
                )}

                {/* Share Button */}
                <Pressable
                    onPress={handleShare}
                    disabled={!canShare || loading}
                    style={[styles.shareBtn, (!canShare || loading) && styles.shareBtnDisabled]}
                >
                    {loading ? (
                        <ActivityIndicator color="white" />
                    ) : (
                        <Text style={styles.shareBtnText}>Share Securely</Text>
                    )}
                </Pressable>

                <View style={{ height: 40 }} />

            </ScrollView>

            {/* Picker Modal */}
            <Modal visible={pickerVisible} transparent animationType="fade">
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <Text style={styles.modalTitle}>Select File Type</Text>
                        <Pressable style={styles.modalOption} onPress={() => processFileSelection('document')}>
                            <Ionicons name="document-text-outline" size={24} color={theme.colors.text.primary} />
                            <Text style={styles.modalOptionText}>Document</Text>
                        </Pressable>
                        <Pressable style={styles.modalOption} onPress={() => processFileSelection('image')}>
                            <Ionicons name="image-outline" size={24} color={theme.colors.text.primary} />
                            <Text style={styles.modalOptionText}>Image</Text>
                        </Pressable>
                        <Pressable style={styles.modalClose} onPress={() => setPickerVisible(false)}>
                            <Text style={styles.modalCloseText}>Cancel</Text>
                        </Pressable>
                    </View>
                </View>
            </Modal>

            <SuccessAnimation
                visible={showSuccess}
                filename={selectedFile?.name || ''}
                onComplete={handleSuccessComplete}
            />
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: theme.colors.bg.primary,
    },
    scrollContent: {
        padding: 16,
    },
    sectionLabel: {
        fontSize: 11,
        color: theme.colors.text.muted,
        textTransform: 'uppercase',
        letterSpacing: 1,
        marginBottom: 8,
        marginTop: 16,
    },
    fileCard: {
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 16,
        padding: 24,
        minHeight: 120,
        justifyContent: 'center',
        alignItems: 'center',
    },
    fileCardEmpty: {
        borderWidth: 2,
        borderColor: 'rgba(61,122,255,0.3)',
        borderStyle: 'dashed',
    },
    fileCardText: {
        color: theme.colors.text.primary,
        fontSize: 15,
        marginTop: 12,
    },
    fileCardSubtext: {
        color: theme.colors.text.muted,
        fontSize: 12,
        marginTop: 4,
    },
    filePreviewRow: {
        flexDirection: 'row',
        alignItems: 'center',
        width: '100%',
    },
    fileThumb: {
        width: 50, height: 50,
        borderRadius: 8,
        backgroundColor: theme.colors.bg.tertiary,
        alignItems: 'center',
        justifyContent: 'center',
    },
    docIcon: {
        width: 40, height: 40,
        backgroundColor: theme.colors.accent.blue,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    imagePlaceholder: {
        width: 40, height: 40, alignItems: 'center', justifyContent: 'center'
    },
    fileName: {
        color: 'white',
        fontWeight: '600',
        fontSize: 15,
    },
    fileSize: {
        color: theme.colors.text.secondary,
        fontSize: 13,
    },
    inputContainer: {
        flexDirection: 'row',
        backgroundColor: theme.colors.bg.tertiary,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.border.light,
        alignItems: 'center',
        paddingRight: 8,
    },
    inputFocused: {
        borderColor: theme.colors.border.focus,
        // shadow...
    },
    input: {
        flex: 1,
        padding: 14,
        color: 'white',
        fontSize: 15,
    },
    plusBtn: {
        width: 32, height: 32,
        borderRadius: 16,
        backgroundColor: theme.colors.accent.blue,
        alignItems: 'center',
        justifyContent: 'center',
    },
    chipContainer: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginTop: 12,
    },
    chip: {
        backgroundColor: theme.colors.bg.tertiary,
        borderRadius: 20,
        paddingVertical: 6,
        paddingHorizontal: 12,
        borderWidth: 1,
        borderColor: theme.colors.border.light,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    chipText: {
        color: theme.colors.text.secondary,
        fontSize: 13,
    },
    pillRow: {
        flexDirection: 'row',
        paddingVertical: 4,
    },
    expiryPill: {
        backgroundColor: theme.colors.bg.tertiary,
        borderRadius: 20,
        paddingVertical: 8,
        paddingHorizontal: 16,
        marginRight: 8,
    },
    expiryPillActive: {
        backgroundColor: theme.colors.accent.blue,
    },
    expiryText: {
        color: theme.colors.text.secondary,
        fontSize: 14,
    },
    expiryTextActive: {
        color: 'white',
    },
    customDateContainer: {
        marginTop: 12,
        backgroundColor: theme.colors.bg.tertiary,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.border.light,
    },
    shareBtn: {
        backgroundColor: theme.colors.accent.blue,
        borderRadius: 16,
        paddingVertical: 16,
        alignItems: 'center',
        marginTop: 32,
        ...theme.shadow.glow(theme.colors.accent.blue),
    },
    shareBtnDisabled: {
        backgroundColor: 'rgba(61,122,255,0.15)',
        shadowOpacity: 0,
        elevation: 0,
    },
    shareBtnText: {
        color: 'white',
        fontWeight: 'bold',
        fontSize: 16,
    },
    modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.7)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    modalContent: {
        width: '80%',
        backgroundColor: theme.colors.bg.elevated,
        borderRadius: 16,
        padding: 24,
    },
    modalTitle: {
        color: 'white',
        fontSize: 18,
        fontWeight: 'bold',
        marginBottom: 20,
        textAlign: 'center',
    },
    modalOption: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 16,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border.light,
        gap: 16,
    },
    modalOptionText: {
        color: 'white',
        fontSize: 16,
    },
    modalClose: {
        marginTop: 20,
        alignItems: 'center',
    },
    modalCloseText: {
        color: theme.colors.text.secondary,
        fontSize: 15,
    },
    modeSelector: {
        flexDirection: 'row',
        gap: 12,
        marginBottom: 16,
    },
    modeButton: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        padding: 12,
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.border.light,
    },
    modeButtonActive: {
        borderColor: theme.colors.accent.blue,
        backgroundColor: 'rgba(61, 122, 255, 0.1)',
    },
    modeText: {
        color: theme.colors.text.secondary,
        fontSize: 14,
        fontWeight: '500',
    },
    modeTextActive: {
        color: theme.colors.accent.blue,
        fontWeight: '600',
    },
    inputHint: {
        color: theme.colors.text.muted,
        fontSize: 11,
        marginTop: 4,
        marginLeft: 4,
    },
});

export default ShareScreen;
