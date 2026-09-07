import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Alert, Image, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import theme from '../theme';
import AnimatedHeader from '../components/AnimatedHeader';
import StatusBadge from '../components/StatusBadge';
import * as storage from '../utils/storage';
import { getCleanImageBase64 } from '../utils/watermark';
import QRCodeModal from '../components/QRCodeModal';
import { getDocumentAnalyticsSummary, getDocumentGrants, revokeAccessToken } from '../lib/supabase';

const DetailScreen = ({ route, navigation }) => {
    const { document: initialDoc } = route.params;
    const [doc, setDoc] = useState(initialDoc);
    const [docData, setDocData] = useState(null);
    const [cloudStats, setCloudStats] = useState(null);
    const [cloudGrants, setCloudGrants] = useState([]);
    const [isLoadingData, setIsLoadingData] = useState(true);
    const [qrVisible, setQrVisible] = useState(false);
    const isFocused = useIsFocused();

    const loadDoc = async () => {
        const docId = doc.uuid || doc.id;
        const updated = await storage.getDocumentByUUID(docId);
        if (updated) setDoc(updated);

        // Load file data for preview
        const fullDoc = await storage.getDocumentWithData(docId);
        setDocData(fullDoc);
        setIsLoadingData(false);

        // Load live cloud analytics & access grants from Supabase
        if (docId) {
            try {
                const [analyticsRes, grantsRes] = await Promise.all([
                    getDocumentAnalyticsSummary(docId),
                    getDocumentGrants(docId)
                ]);
                if (analyticsRes.data) setCloudStats(analyticsRes.data);
                if (grantsRes.data) setCloudGrants(grantsRes.data);
            } catch (err) {
                console.warn('[Detail] Analytics/grants fetch error:', err.message);
            }
        }
    };

    useEffect(() => {
        if (isFocused) {
            loadDoc();
        }
    }, [isFocused]);

    const handleRevoke = () => {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        Alert.alert(
            "Revoke Access",
            "Revoke access to this document? This cannot be undone.",
            [
                { text: "Cancel", style: "cancel" },
                {
                    text: "Revoke",
                    style: "destructive",
                    onPress: async () => {
                        try {
                            let updated = null;
                            if (doc.isCloud || !doc.uuid) {
                                // For cloud documents, we should call a cloud revoke API.
                                // Currently, deleteCloudDocument acts as a soft-delete/revoke
                                // But to just revoke, we might need a specific Supabase call.
                                // If there isn't one, we can just soft delete it.
                                import('../lib/supabase').then(async ({ deleteCloudDocument }) => {
                                    await deleteCloudDocument(doc.id || doc.uuid, doc.storage_path || doc.file_path);
                                    setDoc({ ...doc, status: 'revoked' });
                                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                                });
                                return;
                            } else {
                                updated = await storage.revokeDocument(doc.uuid);
                            }
                            
                            if (updated) {
                                setDoc(updated);
                                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                            } else {
                                Alert.alert("Error", "Could not revoke document.");
                            }
                        } catch (e) {
                            Alert.alert("Error", "Failed to revoke access.");
                        }
                    }
                }
            ]
        );
    };

    const handleVerify = () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        // Navigate to Verify tab -> VerifyLeakScreen
        navigation.navigate('Verify', {
            screen: 'VerifyLeakScreen',
            params: { preloadedDocument: doc }
        });
    };

    if (!doc) {
        return (
            <View style={styles.container}>
                <AnimatedHeader title="Details" showBack={true} onBack={() => navigation.goBack()} />
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ color: 'white' }}>Document not found.</Text>
                </View>
            </View>
        );
    }

    // Build comprehensive recipient list (combining cloud access grants, cloud analytics sessions, and local recipients)
    const sessions = cloudStats?.sessions || [];
    const recipientMap = new Map();

    // 1) Initialize from cloud grants (if online document)
    cloudGrants.forEach(g => {
        const email = g.recipient_email?.toLowerCase();
        if (email) {
            recipientMap.set(email, {
                email,
                grantId: g.id,
                status: g.status || 'active',
                openCount: 0,
                totalViewTime: 0,
                openedAt: null,
                isViewingNow: false,
                isCloud: true,
            });
        }
    });

    // 2) Correlate with viewing sessions
    sessions.forEach(s => {
        const email = s.viewer_email?.toLowerCase();
        if (!email) return;
        const existing = recipientMap.get(email) || {
            email,
            status: 'active',
            openCount: 0,
            totalViewTime: 0,
            openedAt: null,
            isViewingNow: false,
        };
        existing.openCount += 1;
        existing.totalViewTime += (s.duration_seconds || 0);
        if (!existing.openedAt || new Date(s.view_start).getTime() > new Date(existing.openedAt).getTime()) {
            existing.openedAt = s.view_start;
        }
        if (!s.view_end && (Date.now() - new Date(s.updated_at || s.view_start).getTime() < 120000)) {
            existing.isViewingNow = true;
        }
        recipientMap.set(email, existing);
    });

    // 3) Local recipients fallback if recipientMap is empty
    if (recipientMap.size === 0 && Array.isArray(doc.recipients)) {
        doc.recipients.forEach(r => {
            if (r.email) {
                recipientMap.set(r.email.toLowerCase(), {
                    ...r,
                    email: r.email,
                });
            }
        });
    }

    const mergedRecipients = Array.from(recipientMap.values());

    // Stats — prefer live cloud session aggregates if available, fallback to local
    const localTotalOpens = Array.isArray(doc.recipients) && doc.recipients.length > 0
        ? doc.recipients.reduce((a, r) => a + (r.openCount || 0), 0)
        : 0;
    const localTotalSeconds = Array.isArray(doc.recipients) && doc.recipients.length > 0
        ? doc.recipients.reduce((a, r) => a + (r.totalViewTime || 0), 0)
        : 0;

    const totalOpens = (cloudStats && typeof cloudStats.totalViews === 'number' && cloudStats.totalViews > 0)
        ? cloudStats.totalViews
        : (mergedRecipients.reduce((sum, r) => sum + (r.openCount || 0), 0) || localTotalOpens);
    const totalSeconds = (cloudStats && typeof cloudStats.totalDuration === 'number' && cloudStats.totalDuration > 0)
        ? cloudStats.totalDuration
        : (mergedRecipients.reduce((sum, r) => sum + (r.totalViewTime || 0), 0) || localTotalSeconds);

    const formatDuration = (seconds) => {
        const s = Math.max(0, Math.floor(seconds || 0));
        if (s === 0) return '0s';
        if (s < 60) return `${s}s`;
        if (s < 3600) {
            const m = Math.floor(s / 60);
            const remS = s % 60;
            return remS > 0 ? `${m}m ${remS}s` : `${m}m`;
        }
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        return m > 0 ? `${h}h ${m}m` : `${h}h`;
    };

    const timeStr = formatDuration(totalSeconds);

    const totalSecurityAlerts = (cloudStats?.totalScreenshots || 0) + (cloudStats?.totalCopyAttempts || 0) + (doc.securityEvents?.length || 0);

    // Determine if active
    let displayStatus = doc.status;
    if (displayStatus === 'active' && doc.expiresAt < Date.now()) {
        displayStatus = 'expired';
    }

    const formatDate = (ts) => {
        if (!ts) return 'Unknown';
        const d = new Date(ts);
        return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    };

    const handleRevokeRecipient = (grantId, email) => {
        Alert.alert(
            'Revoke Access',
            `Revoke access for ${email}? They will immediately lose access to this document.`,
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Revoke',
                    style: 'destructive',
                    onPress: async () => {
                        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                        try {
                            if (grantId) {
                                await revokeAccessToken(grantId);
                            }
                            loadDoc();
                            Alert.alert('Access Revoked', `Access has been revoked for ${email}`);
                        } catch (err) {
                            Alert.alert('Error', 'Failed to revoke access.');
                        }
                    }
                }
            ]
        );
    };

    // Derive file type from both local (camelCase) and cloud (snake_case) properties
    const derivedMimeType = doc.mimeType || doc.mime_type || 'application/octet-stream';
    const derivedFileType = doc.fileType || (
        derivedMimeType.startsWith('image/') ? 'image' :
        (derivedMimeType === 'application/pdf' || derivedMimeType.includes('pdf')) ? 'pdf' : 'document'
    );

    const getThumbnail = () => {
        if (derivedFileType === 'image' && docData) {
            const displayData = docData.watermarkedData || docData.originalData;
            if (!displayData) return null;
            const cleanBase64 = getCleanImageBase64(displayData);
            return { uri: `data:${derivedMimeType};base64,${cleanBase64}` };
        }
        return null;
    };

    return (
        <View style={styles.container}>
            <AnimatedHeader
                title="Document Details"
                showBack={true}
                onBack={() => navigation.goBack()}
            />

            <ScrollView contentContainerStyle={styles.content}>

                {/* Section 1: Hero Document Card */}
                <Pressable
                    style={styles.previewCard}
                    onPress={() => navigation.navigate('ViewerScreen', {
                        document: doc,
                        documentId: doc.uuid || doc.id,
                    })}
                >
                    {getThumbnail() ? (
                        <Image source={getThumbnail()} style={styles.previewImage} resizeMode="cover" />
                    ) : (
                        <View style={styles.docPlaceholder}>
                            <Ionicons name="document-text" size={40} color="white" />
                        </View>
                    )}
                    <View style={styles.previewOverlay}>
                        <Text style={styles.previewText}>{doc.filename}</Text>
                    </View>
                    <Text style={styles.tapLabel}>Tap to open secure viewer</Text>
                </Pressable>

                {/* Section 2: Info Grid */}
                <View style={styles.grid}>
                    <View style={styles.gridItem}>
                        <View style={styles.gridIcon}><Ionicons name="calendar-outline" size={16} color="white" /></View>
                        <Text style={styles.gridValue}>{formatDate(doc.sharedAt).split(' ')[0]}</Text>
                        <Text style={styles.gridLabel}>Shared On</Text>
                    </View>
                    <View style={styles.gridItem}>
                        <View style={styles.gridIcon}><Ionicons name="time-outline" size={16} color="white" /></View>
                        <Text style={[styles.gridValue, displayStatus !== 'active' && { color: theme.colors.status.danger }]}>
                            {displayStatus === 'active' ? formatDate(doc.expiresAt).split(' ')[0] : (displayStatus === 'revoked' ? 'Revoked' : 'Expired')}
                        </Text>
                        <Text style={styles.gridLabel}>Expires</Text>
                    </View>
                    <View style={styles.gridItem}>
                        <View style={styles.gridIcon}><Ionicons name="eye-outline" size={16} color={theme.colors.accent.blue} /></View>
                        <Text style={styles.gridValue}>{totalOpens}</Text>
                        <Text style={styles.gridLabel}>Total Opens</Text>
                    </View>
                    <View style={styles.gridItem}>
                        <View style={styles.gridIcon}><Ionicons name="hourglass-outline" size={16} color={theme.colors.status.success} /></View>
                        <Text style={styles.gridValue}>{timeStr}</Text>
                        <Text style={styles.gridLabel}>Reading Time</Text>
                    </View>
                </View>

                {/* Section 2b: Detailed Analytics & Audit Trail Hero Button */}
                <Pressable
                    style={styles.analyticsButton}
                    onPress={() => navigation.navigate('DocumentAnalytics', {
                        documentId: doc.id || doc.uuid,
                        documentName: doc.filename,
                        recipients: mergedRecipients
                    })}
                >
                    <View style={styles.analyticsIconWrap}>
                        <Ionicons name="analytics" size={22} color={theme.colors.accent.blue} />
                    </View>
                    <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                            <Text style={styles.analyticsButtonTitle}>Document View Analytics</Text>
                            <View style={styles.liveAuditPill}>
                                <Text style={styles.liveAuditPillText}>AUDIT TRAIL</Text>
                            </View>
                        </View>
                        <Text style={styles.analyticsButtonSubtitle}>
                            {totalOpens} {totalOpens === 1 ? 'open' : 'opens'} · {timeStr} reading time · {totalSecurityAlerts} alert{totalSecurityAlerts === 1 ? '' : 's'}
                        </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={theme.colors.text.muted} />
                </Pressable>

                {/* Section 3: Recipients */}
                <View style={styles.sectionHeaderRow}>
                    <Text style={styles.sectionTitle}>SHARED WITH ({mergedRecipients.length})</Text>
                </View>
                <View style={styles.sectionContainer}>
                    {mergedRecipients.length === 0 ? (
                        <View style={{ paddingVertical: 14, alignItems: 'center' }}>
                            <Text style={{ color: theme.colors.text.muted, fontSize: 13 }}>No recipients registered yet.</Text>
                        </View>
                    ) : (
                        mergedRecipients.map((r, i) => (
                            <View key={i} style={styles.recipientRow}>
                                <View style={[styles.dot, r.isViewingNow ? { backgroundColor: '#10B981' } : (r.openCount > 0 ? { backgroundColor: theme.colors.status.active } : { backgroundColor: '#6b7280' })]} />
                                <View style={{ flex: 1 }}>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                        <Text style={styles.recipientEmail}>{r.email}</Text>
                                        {r.isViewingNow && (
                                            <View style={styles.viewingNowPill}>
                                                <Text style={styles.viewingNowPillText}>VIEWING NOW</Text>
                                            </View>
                                        )}
                                    </View>
                                    <Text style={styles.recipientMeta}>
                                        {r.openCount > 0
                                            ? `Opened · ${r.openCount} ${r.openCount === 1 ? 'open' : 'opens'} (${formatDuration(r.totalViewTime)})`
                                            : 'Pending · Not opened yet'}
                                    </Text>
                                </View>
                                {r.status !== 'revoked' && r.grantId && (
                                    <Pressable
                                        onPress={() => handleRevokeRecipient(r.grantId, r.email)}
                                        hitSlop={8}
                                        style={styles.revokeRecipientBtn}
                                    >
                                        <Ionicons name="ban-outline" size={16} color={theme.colors.status.danger} />
                                    </Pressable>
                                )}
                            </View>
                        ))
                    )}
                </View>

                {/* Section 4: Security Activity */}
                <Text style={styles.sectionTitle}>SECURITY ACTIVITY</Text>
                <View style={styles.sectionContainer}>
                    {(!doc.securityEvents || doc.securityEvents.length === 0) ? (
                        <View style={{ paddingVertical: 12, alignItems: 'center' }}>
                            <Text style={styles.noEvents}>No security violations detected</Text>
                        </View>
                    ) : (
                        <View style={styles.timeline}>
                            {doc.securityEvents.slice(0, 3).map((e, i) => ( // Show top 3
                                <View key={i} style={styles.eventRow}>
                                    <View style={[styles.eventDot,
                                    e.eventType === 'screenshot' ? { backgroundColor: theme.colors.status.danger } :
                                        e.eventType === 'screen_recording' ? { backgroundColor: theme.colors.status.warning } :
                                            { backgroundColor: theme.colors.status.purple }
                                    ]} />
                                    <View style={styles.eventLine} />
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.eventText}>
                                            {e.eventType === 'screenshot' ? 'Screenshot Detected' :
                                                e.eventType === 'screen_recording' ? 'Recording Detected' : 'Copy Blocked'}
                                        </Text>
                                        <Text style={styles.eventTime}>{formatDate(e.timestamp)}</Text>
                                    </View>
                                </View>
                            ))}
                        </View>
                    )}
                    <Pressable onPress={() => navigation.navigate('Security')}>
                        <Text style={styles.viewLogLink}>View Full Security Log →</Text>
                    </Pressable>
                </View>

                {/* Actions */}
                <View style={styles.actionsRow}>
                    <Pressable style={styles.revokeBtn} onPress={handleRevoke}>
                        <Text style={styles.revokeText}>Revoke All Access</Text>
                    </Pressable>
                    <Pressable style={styles.verifyBtn} onPress={handleVerify}>
                        <Text style={styles.verifyText}>Verify Watermark</Text>
                    </Pressable>
                </View>

                {/* Secondary Actions */}
                <View style={styles.secondaryActions}>
                    <Pressable
                        style={styles.actionButton}
                        onPress={() => navigation.navigate('Comments', { documentId: doc.uuid, documentName: doc.filename })}
                    >
                        <Ionicons name="chatbubbles-outline" size={20} color="white" />
                        <Text style={styles.actionText}>Comments ({doc.commentCount || 0})</Text>
                    </Pressable>

                    <Pressable
                        style={styles.actionButton}
                        onPress={() => setQrVisible(true)}
                    >
                        <Ionicons name="qr-code-outline" size={20} color="white" />
                        <Text style={styles.actionText}>QR Code</Text>
                    </Pressable>
                </View>

                <View style={{ height: 40 }} />
            </ScrollView>

            <QRCodeModal
                visible={qrVisible}
                onClose={() => setQrVisible(false)}
                documentId={doc.uuid}
                documentName={doc.filename}
            // Recipient email handling could be added if we were selecting a recipient to share with
            // For now, general deep link or we assume owner share logic
            />
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: theme.colors.bg.primary,
    },
    content: {
        padding: 16,
    },
    previewCard: {
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 16,
        padding: 16,
        alignItems: 'center',
        marginBottom: 24,
    },
    previewImage: {
        width: '100%',
        height: 180,
        borderRadius: 12,
    },
    docPlaceholder: {
        width: 60, height: 60,
        borderRadius: 12,
        backgroundColor: theme.colors.accent.blue,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 12,
    },
    previewOverlay: {
        marginTop: 12,
    },
    analyticsButton: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 12,
        padding: 14,
        marginBottom: 20,
        borderWidth: 1,
        borderColor: 'rgba(61, 122, 255, 0.25)',
        gap: 12,
    },
    analyticsIconWrap: {
        width: 38,
        height: 38,
        borderRadius: 19,
        backgroundColor: 'rgba(61, 122, 255, 0.15)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    analyticsButtonTitle: {
        color: 'white',
        fontSize: 14,
        fontWeight: '600',
    },
    analyticsButtonSubtitle: {
        color: theme.colors.text.secondary,
        fontSize: 12,
        marginTop: 2,
    },
    previewText: {
        fontSize: 15,
        color: 'white',
        fontWeight: '600',
    },
    tapLabel: {
        fontSize: 12,
        color: theme.colors.text.muted,
        marginTop: 8,
    },
    grid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 12,
        marginBottom: 24,
    },
    gridItem: {
        width: '48%',
        backgroundColor: theme.colors.bg.tertiary,
        borderRadius: 12,
        padding: 16,
        borderWidth: 1,
        borderColor: theme.colors.border.subtle,
    },
    gridIcon: {
        width: 32, height: 32,
        borderRadius: 16,
        backgroundColor: theme.colors.bg.secondary,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 8,
    },
    gridValue: {
        fontSize: 20,
        fontWeight: '600',
        color: 'white',
        marginBottom: 2,
    },
    gridLabel: {
        fontSize: 12,
        color: theme.colors.text.muted,
    },
    sectionTitle: {
        fontSize: 11,
        color: theme.colors.text.muted,
        letterSpacing: 1,
        marginBottom: 12,
    },
    sectionContainer: {
        marginBottom: 24,
    },
    recipientRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 8,
        gap: 12,
    },
    dot: {
        width: 8, height: 8, borderRadius: 4,
    },
    recipientEmail: {
        color: 'white',
        fontSize: 14,
    },
    recipientMeta: {
        color: theme.colors.text.muted,
        fontSize: 12,
    },
    noEvents: {
        color: theme.colors.text.muted,
        fontSize: 13,
        fontStyle: 'italic',
        marginBottom: 8,
    },
    viewLogLink: {
        color: theme.colors.accent.blue,
        fontSize: 13,
        marginTop: 8,
    },
    timeline: {
        paddingLeft: 4,
    },
    eventRow: {
        flexDirection: 'row',
        marginBottom: 16,
        position: 'relative',
    },
    eventDot: {
        width: 8, height: 8, borderRadius: 4,
        marginTop: 6,
        marginRight: 12,
        zIndex: 1,
    },
    eventLine: {
        position: 'absolute',
        left: 3, top: 14, bottom: -14,
        width: 2,
        backgroundColor: theme.colors.border.light,
        zIndex: 0,
    },
    eventText: {
        color: 'white', fontSize: 14, fontWeight: '500',
    },
    eventTime: {
        color: theme.colors.text.muted,
        fontSize: 12,
    },
    actionsRow: {
        flexDirection: 'row',
        gap: 16,
    },
    revokeBtn: {
        flex: 1,
        borderWidth: 1.5,
        borderColor: theme.colors.status.danger,
        borderRadius: 12,
        paddingVertical: 14,
        alignItems: 'center',
    },
    revokeText: {
        color: theme.colors.status.danger,
        fontWeight: '600',
    },
    verifyBtn: {
        flex: 1,
        borderWidth: 1.5,
        borderColor: theme.colors.accent.blue,
        borderRadius: 12,
        paddingVertical: 14,
        alignItems: 'center',
    },
    verifyText: {
        color: theme.colors.accent.blue,
        fontWeight: '600',
    },
    secondaryActions: {
        flexDirection: 'row',
        gap: 12,
        marginTop: 16,
    },
    actionButton: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: theme.colors.bg.secondary,
        paddingVertical: 14,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.border.light,
    },
    actionText: {
        color: 'white',
        fontWeight: '600',
        fontSize: 14,
    },
    liveAuditPill: {
        backgroundColor: 'rgba(61, 122, 255, 0.15)',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
        marginLeft: 8,
    },
    liveAuditPillText: {
        color: theme.colors.accent.blue,
        fontSize: 9,
        fontWeight: '800',
        letterSpacing: 0.5,
    },
    viewingNowPill: {
        backgroundColor: 'rgba(16, 185, 129, 0.15)',
        borderColor: 'rgba(16, 185, 129, 0.3)',
        borderWidth: 1,
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
    },
    viewingNowPillText: {
        color: '#10B981',
        fontSize: 9,
        fontWeight: '800',
        letterSpacing: 0.5,
    },
    revokeRecipientBtn: {
        padding: 6,
        borderRadius: 6,
        backgroundColor: 'rgba(239, 68, 68, 0.1)',
        marginLeft: 8,
    },
    sectionHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 8,
    },
});

export default DetailScreen;
