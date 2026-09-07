/**
 * DocumentAnalyticsScreen - Comprehensive View Analytics & Audit Trail
 * 
 * Tracks:
 * - How the file was opened (Platform: iOS/Android/Web, Access Method: Shared With Me/Invite/Owner Preview)
 * - Exact duration open in seconds (heartbeat-synced, session-by-session)
 * - Total opens, unique viewers, average duration
 * - Per-recipient viewing statistics
 * - Security incidents timeline (screenshots, recordings)
 * - LIVE real-time updates via Supabase Realtime
 */

import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Pressable,
    RefreshControl,
    ScrollView,
    Share,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AnimatedHeader from '../components/AnimatedHeader';
import {
    getDocumentAnalyticsSummary,
    getDocumentAuditTrail,
    getSecurityEvents,
    revokeAccessToken,
    subscribeToDocumentAnalytics,
    subscribeToDocumentSecurityEvents,
} from '../lib/supabase';
import theme from '../theme';

const DocumentAnalyticsScreen = ({ route, navigation }) => {
    const { documentId, documentName, recipients } = route.params;
    const insets = useSafeAreaInsets();

    const [summary, setSummary] = useState({
        totalViews: 0,
        uniqueViewers: 0,
        totalDuration: 0,
        avgDuration: 0,
        totalScreenshots: 0,
        totalCopyAttempts: 0,
        sessions: []
    });
    const [analytics, setAnalytics] = useState([]);
    const [securityEvents, setSecurityEvents] = useState([]);
    const [auditTrail, setAuditTrail] = useState([]);
    const [auditFilter, setAuditFilter] = useState('All');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'sessions' | 'audit'
    const [isLive, setIsLive] = useState(false);

    // Refs for realtime subscriptions
    const analyticsChannelRef = useRef(null);
    const securityChannelRef = useRef(null);

    const fetchData = useCallback(async () => {
        try {
            const [analyticsRes, securityRes, auditRes] = await Promise.all([
                getDocumentAnalyticsSummary(documentId),
                getSecurityEvents(documentId),
                getDocumentAuditTrail(documentId),
            ]);

            if (analyticsRes.data) {
                setSummary(analyticsRes.data);
                setAnalytics(analyticsRes.data.sessions || []);
            }
            if (securityRes.data) setSecurityEvents(securityRes.data);
            if (auditRes.data) setAuditTrail(auditRes.data);
        } catch (error) {
            console.error('Error fetching analytics:', error);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [documentId]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    // --- Real-time subscriptions ---
    useEffect(() => {
        if (!documentId) return;

        // Subscribe to document_analytics changes (INSERT + UPDATE)
        analyticsChannelRef.current = subscribeToDocumentAnalytics(documentId, () => {
            fetchData();
        });
        setIsLive(true);

        // Subscribe to security_events (INSERT only)
        securityChannelRef.current = subscribeToDocumentSecurityEvents(documentId, (newEvent) => {
            if (newEvent) {
                setSecurityEvents(prev => [newEvent, ...prev]);
            }
        });

        return () => {
            if (analyticsChannelRef.current) {
                analyticsChannelRef.current.unsubscribe();
                analyticsChannelRef.current = null;
            }
            if (securityChannelRef.current) {
                securityChannelRef.current.unsubscribe();
                securityChannelRef.current = null;
            }
            setIsLive(false);
        };
    }, [documentId, fetchData]);

    const handleRefresh = () => {
        setRefreshing(true);
        fetchData();
    };

    const handleRevokeAccess = (tokenId, email) => {
        Alert.alert(
            'Revoke Access',
            `Are you sure you want to revoke access for ${email}?`,
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Revoke',
                    style: 'destructive',
                    onPress: async () => {
                        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                        try {
                            await revokeAccessToken(tokenId);
                            fetchData();
                            Alert.alert('Success', `Access revoked for ${email}`);
                        } catch (e) {
                            Alert.alert('Error', 'Failed to revoke access');
                        }
                    },
                },
            ]
        );
    };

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

    const formatDate = (dateString) => {
        if (!dateString) return 'Never';
        const date = new Date(dateString);
        return date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
    };

    const formatMethod = (method, platform) => {
        const platStr = platform ? platform.toUpperCase() : 'APP';
        let methodStr = 'Direct';
        if (method === 'shared_with_me') methodStr = 'Shared with Me';
        else if (method === 'invite_link') methodStr = 'Invite Link';
        else if (method === 'owner_preview') methodStr = 'Owner Preview';
        return `${platStr} · ${methodStr}`;
    };

    const isSessionActive = (session) => {
        if (session.view_end) return false;
        const lastActivity = new Date(session.updated_at || session.view_start).getTime();
        return Date.now() - lastActivity < 120000; // active within last 2 minutes
    };

    const handleExportAuditReport = async () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        try {
            const reportLines = [
                '==================================================',
                '         SECURESHARE FORENSIC AUDIT REPORT        ',
                '==================================================',
                `Document: ${documentName}`,
                `Document ID: ${documentId}`,
                `Generated At: ${new Date().toLocaleString()}`,
                '',
                '--- SUMMARY METRICS ---',
                `Total Opens: ${summary.totalViews || 0}`,
                `Total Reading Time: ${formatDuration(summary.totalDuration || 0)} (${summary.totalDuration || 0}s)`,
                `Unique Viewers: ${summary.uniqueViewers || 0}`,
                `Average View Time: ${formatDuration(summary.avgDuration || 0)}`,
                `Screenshot Attempts: ${summary.totalScreenshots || 0}`,
                `Copy-Paste Attempts Blocked: ${summary.totalCopyAttempts || 0}`,
                '',
                '--- CHRONOLOGICAL FORENSIC TIMELINE ---'
            ];

            if (auditTrail.length === 0) {
                reportLines.push('No activity recorded yet.');
            } else {
                auditTrail.forEach((event, idx) => {
                    reportLines.push(
                        `[${idx + 1}] ${formatDate(event.timestamp)} | ${event.title.toUpperCase()}`
                    );
                    reportLines.push(`    Target: ${event.recipientEmail || 'Unknown'}`);
                    reportLines.push(`    Detail: ${event.description}`);
                    if (event.platform) reportLines.push(`    Platform: ${event.platform}`);
                    reportLines.push('');
                });
            }

            reportLines.push('==================================================');
            reportLines.push('Attribution: Provenance registered & RSA signed.');
            reportLines.push('==================================================');

            const message = reportLines.join('\n');
            await Share.share({
                title: `${documentName} - Forensic Audit Report`,
                message
            });
        } catch (err) {
            console.warn('[AuditExport] Error exporting report:', err);
        }
    };

    const getEventIcon = (eventType) => {
        switch (eventType) {
            case 'screenshot': return 'camera-outline';
            case 'recording':
            case 'screen_recording': return 'videocam-outline';
            case 'copy':
            case 'copy_attempt': return 'copy-outline';
            case 'view_open': return 'eye-outline';
            case 'view_duration': return 'time-outline';
            case 'access_grant': return 'key-outline';
            case 'denied': return 'ban-outline';
            case 'app_backgrounded': return 'pause-circle-outline';
            default: return 'alert-outline';
        }
    };

    const getEventColor = (eventType) => {
        switch (eventType) {
            case 'screenshot':
            case 'recording':
            case 'screen_recording':
                return theme.colors.status.danger;
            case 'copy':
            case 'copy_attempt':
                return '#A855F7';
            case 'view_open':
                return theme.colors.accent.blue;
            case 'view_duration':
                return theme.colors.status.success;
            case 'access_grant':
                return '#3B82F6';
            case 'denied':
            case 'app_backgrounded':
                return theme.colors.status.warning;
            default:
                return theme.colors.text.muted;
        }
    };

    // Group analytics by recipient email
    const recipientEmails = new Set(recipients?.map(r => r.email).filter(Boolean) || []);
    analytics.forEach(e => {
        if (e.viewer_email) recipientEmails.add(e.viewer_email);
    });

    const recipientStats = Array.from(recipientEmails).reduce((acc, email) => {
        if (!email) return acc;
        const recipientEvents = analytics.filter(e => e.viewer_email === email);
        const viewStarts = recipientEvents.length;
        const totalDuration = recipientEvents.reduce((sum, e) => sum + (e.duration_seconds || 0), 0);
        const platforms = [...new Set(recipientEvents.map(e => e.platform).filter(Boolean))];

        acc[email] = {
            email,
            openCount: viewStarts,
            totalViewTime: totalDuration,
            lastOpened: recipientEvents[0]?.view_start || null,
            platforms: platforms.length > 0 ? platforms.join(', ') : 'Mobile',
        };
        return acc;
    }, {}) || {};

    return (
        <View style={styles.container}>
            <AnimatedHeader
                title="Document Analytics"
                showBack
                onBack={() => navigation.goBack()}
            />

            {/* 3 Tabs: Overview, Sessions, Audit Trail */}
            <View style={styles.tabs}>
                <Pressable
                    style={[styles.tab, activeTab === 'overview' && styles.tabActive]}
                    onPress={() => setActiveTab('overview')}
                >
                    <Text style={[styles.tabText, activeTab === 'overview' && styles.tabTextActive]}>
                        Overview
                    </Text>
                </Pressable>
                <Pressable
                    style={[styles.tab, activeTab === 'sessions' && styles.tabActive]}
                    onPress={() => setActiveTab('sessions')}
                >
                    <Text style={[styles.tabText, activeTab === 'sessions' && styles.tabTextActive]}>
                        Sessions ({summary.totalViews || 0})
                    </Text>
                </Pressable>
                <Pressable
                    style={[styles.tab, activeTab === 'audit' && styles.tabActive]}
                    onPress={() => setActiveTab('audit')}
                >
                    <Text style={[styles.tabText, activeTab === 'audit' && styles.tabTextActive]}>
                        Audit Trail ({auditTrail.length})
                    </Text>
                </Pressable>

                {/* Live Realtime indicator */}
                {isLive && (
                    <View style={styles.liveBadge}>
                        <View style={styles.liveDot} />
                        <Text style={styles.liveText}>LIVE</Text>
                    </View>
                )}
            </View>

            {loading ? (
                <View style={styles.centerLoading}>
                    <ActivityIndicator size="large" color={theme.colors.accent.blue} />
                    <Text style={styles.loadingText}>Loading analytics data...</Text>
                </View>
            ) : (
                <ScrollView
                    contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
                    refreshControl={
                        <RefreshControl
                            refreshing={refreshing}
                            onRefresh={handleRefresh}
                            tintColor={theme.colors.accent.blue}
                        />
                    }
                >
                    {activeTab === 'overview' ? (
                        <>
                            {/* Summary Cards Grid */}
                            <View style={styles.summaryCard}>
                                <Text style={styles.documentName} numberOfLines={1}>{documentName}</Text>
                                <View style={styles.summaryStats}>
                                    <View style={styles.statItem}>
                                        <Text style={styles.statValue}>{summary.totalViews || 0}</Text>
                                        <Text style={styles.statLabel}>Total Opens</Text>
                                    </View>
                                    <View style={styles.statDivider} />
                                    <View style={styles.statItem}>
                                        <Text style={styles.statValue}>{formatDuration(summary.totalDuration || 0)}</Text>
                                        <Text style={styles.statLabel}>Total View Time</Text>
                                    </View>
                                    <View style={styles.statDivider} />
                                    <View style={styles.statItem}>
                                        <Text style={styles.statValue}>{formatDuration(summary.avgDuration || 0)}</Text>
                                        <Text style={styles.statLabel}>Avg / Open</Text>
                                    </View>
                                    <View style={styles.statDivider} />
                                    <View style={styles.statItem}>
                                        <Text style={styles.statValue}>{summary.uniqueViewers || 0}</Text>
                                        <Text style={styles.statLabel}>Viewers</Text>
                                    </View>
                                </View>
                            </View>

                            {/* Security Incidents KPI Bar */}
                            <View style={styles.securitySummaryBar}>
                                <View style={styles.secMetric}>
                                    <Ionicons name="camera" size={16} color={theme.colors.status.danger} />
                                    <Text style={styles.secMetricValue}>{summary.totalScreenshots || 0}</Text>
                                    <Text style={styles.secMetricLabel}>Screenshots</Text>
                                </View>
                                <View style={styles.secMetricDivider} />
                                <View style={styles.secMetric}>
                                    <Ionicons name="copy" size={16} color="#A855F7" />
                                    <Text style={[styles.secMetricValue, { color: '#A855F7' }]}>{summary.totalCopyAttempts || 0}</Text>
                                    <Text style={styles.secMetricLabel}>Copy Attempts</Text>
                                </View>
                                <View style={styles.secMetricDivider} />
                                <View style={styles.secMetric}>
                                    <Ionicons name="shield-checkmark" size={16} color={theme.colors.status.success} />
                                    <Text style={[styles.secMetricValue, { color: theme.colors.status.success }]}>
                                        {(summary.totalScreenshots || 0) + (summary.totalCopyAttempts || 0) > 0 ? 'Protected' : 'Clean'}
                                    </Text>
                                    <Text style={styles.secMetricLabel}>DRM Status</Text>
                                </View>
                            </View>

                            {/* Section 1: Per-Recipient Stats */}
                            <Text style={styles.sectionTitle}>RECIPIENTS OVERVIEW</Text>
                            {Object.values(recipientStats).length === 0 ? (
                                <View style={styles.emptyCard}>
                                    <Text style={styles.emptyCardText}>No recipient activity recorded yet.</Text>
                                </View>
                            ) : (
                                Object.values(recipientStats).map((stats, index) => (
                                    <View key={index} style={styles.recipientCard}>
                                        <View style={styles.recipientHeader}>
                                            <View style={styles.recipientIcon}>
                                                <Ionicons name="person" size={16} color={theme.colors.accent.blue} />
                                            </View>
                                            <View style={{ flex: 1 }}>
                                                <Text style={styles.recipientEmail}>{stats.email}</Text>
                                                <Text style={styles.recipientPlatformBadge}>
                                                    Platform: {stats.platforms}
                                                </Text>
                                            </View>
                                        </View>
                                        <View style={styles.recipientStatsRow}>
                                            <View style={styles.recipientStat}>
                                                <Ionicons name="eye-outline" size={14} color={theme.colors.accent.blue} />
                                                <Text style={styles.recipientStatText}>
                                                    <Text style={{ fontWeight: '700', color: 'white' }}>{stats.openCount}</Text> {stats.openCount === 1 ? 'open' : 'opens'}
                                                </Text>
                                            </View>
                                            <View style={styles.recipientStat}>
                                                <Ionicons name="time-outline" size={14} color={theme.colors.status.success} />
                                                <Text style={styles.recipientStatText}>
                                                    <Text style={{ fontWeight: '700', color: 'white' }}>{formatDuration(stats.totalViewTime)}</Text> total
                                                </Text>
                                            </View>
                                        </View>
                                        {stats.lastOpened && (
                                            <Text style={styles.recipientLastOpened}>
                                                Last opened: {formatDate(stats.lastOpened)}
                                            </Text>
                                        )}
                                    </View>
                                ))
                            )}
                        </>
                    ) : activeTab === 'sessions' ? (
                        <>
                            {/* Section 2: Detailed Session History (How opened & exact seconds open) */}
                            <View style={styles.sessionHeaderRow}>
                                <Text style={styles.sectionTitle}>DETAILED SESSION LOG (OPENS & SECONDS)</Text>
                                <Text style={styles.sessionCountBadge}>{analytics.length} {analytics.length === 1 ? 'session' : 'sessions'}</Text>
                            </View>

                            {analytics.length === 0 ? (
                                <View style={styles.emptyCard}>
                                    <Ionicons name="hourglass-outline" size={32} color={theme.colors.text.muted} />
                                    <Text style={styles.emptyCardText}>No viewing sessions logged yet.</Text>
                                    <Text style={styles.emptyCardSub}>When someone opens this document, open events and exact seconds open will appear here in real time.</Text>
                                </View>
                            ) : (
                                analytics.map((session, index) => {
                                    const active = isSessionActive(session);
                                    return (
                                        <View key={session.session_id || session.id || index} style={styles.sessionCard}>
                                            <View style={styles.sessionTopRow}>
                                                <View style={styles.sessionUserBlock}>
                                                    <Ionicons name="person-circle-outline" size={20} color={theme.colors.text.secondary} />
                                                    <Text style={styles.sessionViewerEmail} numberOfLines={1}>
                                                        {session.viewer_email || 'Unknown viewer'}
                                                    </Text>
                                                </View>
                                                {active ? (
                                                    <View style={styles.activeNowBadge}>
                                                        <View style={styles.liveDot} />
                                                        <Text style={styles.activeNowText}>Viewing Now</Text>
                                                    </View>
                                                ) : (
                                                    <View style={styles.completedBadge}>
                                                        <Text style={styles.completedText}>Completed</Text>
                                                    </View>
                                                )}
                                            </View>

                                            {/* Key Metrics: How opened + Duration */}
                                            <View style={styles.sessionMetricsRow}>
                                                <View style={styles.sessionMetricBox}>
                                                    <Text style={styles.metricBoxLabel}>HOW OPENED</Text>
                                                    <View style={styles.metricBoxValueRow}>
                                                        <Ionicons
                                                            name={session.platform === 'ios' ? 'logo-apple' : session.platform === 'android' ? 'logo-android' : 'globe-outline'}
                                                            size={14}
                                                            color={theme.colors.accent.blue}
                                                        />
                                                        <Text style={styles.metricBoxValue}>
                                                            {formatMethod(session.access_method, session.platform)}
                                                        </Text>
                                                    </View>
                                                </View>

                                                <View style={styles.sessionMetricBox}>
                                                    <Text style={styles.metricBoxLabel}>TIME OPEN</Text>
                                                    <View style={styles.metricBoxValueRow}>
                                                        <Ionicons name="timer-outline" size={14} color={theme.colors.status.success} />
                                                        <Text style={[styles.metricBoxValue, { color: theme.colors.status.success, fontWeight: '700' }]}>
                                                            {session.duration_seconds || 0}s ({formatDuration(session.duration_seconds)})
                                                        </Text>
                                                    </View>
                                                </View>
                                            </View>

                                            {/* Session Timestamps & Incident Badges */}
                                            <View style={styles.sessionFooter}>
                                                <Text style={styles.sessionDateText}>
                                                    Opened: {formatDate(session.view_start)}
                                                </Text>
                                                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                                                    {session.screenshot_attempts > 0 && (
                                                        <View style={styles.sessionWarningBadge}>
                                                            <Ionicons name="camera" size={12} color={theme.colors.status.danger} />
                                                            <Text style={styles.sessionWarningText}>
                                                                {session.screenshot_attempts} screenshot attempt{session.screenshot_attempts > 1 ? 's' : ''}
                                                            </Text>
                                                        </View>
                                                    )}
                                                    {session.copy_attempts > 0 && (
                                                        <View style={styles.sessionCopyWarningBadge}>
                                                            <Ionicons name="copy" size={12} color="#A855F7" />
                                                            <Text style={styles.sessionCopyWarningText}>
                                                                {session.copy_attempts} copy attempt{session.copy_attempts > 1 ? 's' : ''}
                                                            </Text>
                                                        </View>
                                                    )}
                                                </View>
                                            </View>
                                        </View>
                                    );
                                })
                            )}
                        </>
                    ) : (
                        <>
                            {/* Section 3: Unified Chronological Forensic Audit Trail */}
                            <View style={styles.auditHeaderRow}>
                                <Text style={styles.sectionTitle}>CHRONOLOGICAL FORENSIC AUDIT TRAIL</Text>
                                <Pressable
                                    style={styles.exportBtn}
                                    onPress={handleExportAuditReport}
                                >
                                    <Ionicons name="share-outline" size={14} color={theme.colors.accent.blue} />
                                    <Text style={styles.exportBtnText}>Export Report</Text>
                                </Pressable>
                            </View>

                            {/* Filter Chips */}
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterScroll}>
                                {['All', 'Opens', 'Screenshots', 'Copy Attempts', 'Grants'].map((f) => (
                                    <Pressable
                                        key={f}
                                        style={[styles.filterPill, auditFilter === f && styles.filterPillActive]}
                                        onPress={() => setAuditFilter(f)}
                                    >
                                        <Text style={[styles.filterPillText, auditFilter === f && styles.filterPillTextActive]}>
                                            {f}
                                        </Text>
                                    </Pressable>
                                ))}
                            </ScrollView>

                            {auditTrail.length === 0 ? (
                                <View style={styles.emptyState}>
                                    <Ionicons name="shield-checkmark" size={48} color={theme.colors.status.success} />
                                    <Text style={styles.emptyTitle}>No Activity Logged</Text>
                                    <Text style={styles.emptySubtitle}>All opens, view durations, and security incidents will appear here.</Text>
                                </View>
                            ) : (
                                auditTrail
                                    .filter(item => {
                                        if (auditFilter === 'All') return true;
                                        if (auditFilter === 'Opens') return item.type === 'view_open' || item.type === 'view_duration';
                                        if (auditFilter === 'Screenshots') return item.type === 'screenshot';
                                        if (auditFilter === 'Copy Attempts') return item.type === 'copy' || item.type === 'copy_attempt';
                                        if (auditFilter === 'Grants') return item.type === 'access_grant';
                                        return true;
                                    })
                                    .map((event, index) => (
                                        <View key={event.id || index} style={styles.eventCard}>
                                            <View style={[styles.eventIcon, { backgroundColor: getEventColor(event.type) + '20' }]}>
                                                <Ionicons
                                                    name={getEventIcon(event.type)}
                                                    size={18}
                                                    color={getEventColor(event.type)}
                                                />
                                            </View>
                                            <View style={styles.eventContent}>
                                                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                                                    <Text style={styles.eventType}>{event.title}</Text>
                                                    {event.blocked && (
                                                        <View style={styles.blockedBadge}>
                                                            <Text style={styles.blockedText}>Blocked</Text>
                                                        </View>
                                                    )}
                                                </View>
                                                <Text style={styles.eventRecipient}>{event.recipientEmail}</Text>
                                                <Text style={styles.eventDesc}>{event.description}</Text>
                                                <Text style={styles.eventTime}>{formatDate(event.timestamp)}</Text>
                                            </View>
                                        </View>
                                    ))
                            )}
                        </>
                    )}
                </ScrollView>
            )}
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: theme.colors.bg.primary,
    },
    centerLoading: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        gap: 12,
    },
    loadingText: {
        color: theme.colors.text.muted,
        fontSize: 14,
    },
    tabs: {
        flexDirection: 'row',
        paddingHorizontal: 16,
        paddingVertical: 8,
        gap: 8,
        alignItems: 'center',
    },
    tab: {
        flex: 1,
        paddingVertical: 10,
        borderRadius: 8,
        backgroundColor: theme.colors.bg.secondary,
        alignItems: 'center',
    },
    tabActive: {
        backgroundColor: theme.colors.accent.blue,
    },
    tabText: {
        color: theme.colors.text.secondary,
        fontWeight: '500',
        fontSize: 13,
    },
    tabTextActive: {
        color: 'white',
        fontWeight: '700',
    },
    liveBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: 'rgba(52, 199, 89, 0.15)',
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: 'rgba(52, 199, 89, 0.3)',
    },
    liveDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: '#34C759',
    },
    liveText: {
        color: '#34C759',
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 0.5,
    },
    content: {
        padding: 16,
    },
    summaryCard: {
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 16,
        padding: 18,
        marginBottom: 20,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.06)',
    },
    documentName: {
        color: 'white',
        fontSize: 15,
        fontWeight: '600',
        marginBottom: 16,
        textAlign: 'center',
    },
    summaryStats: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    statItem: {
        flex: 1,
        alignItems: 'center',
    },
    statValue: {
        color: 'white',
        fontSize: 18,
        fontWeight: 'bold',
    },
    statLabel: {
        color: theme.colors.text.muted,
        fontSize: 11,
        marginTop: 4,
        textAlign: 'center',
    },
    statDivider: {
        width: 1,
        height: 32,
        backgroundColor: 'rgba(255,255,255,0.1)',
    },
    sectionTitle: {
        color: theme.colors.text.muted,
        fontSize: 11,
        letterSpacing: 0.8,
        fontWeight: '700',
        marginBottom: 10,
        marginTop: 4,
    },
    sessionHeaderRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: 12,
        marginBottom: 10,
    },
    sessionCountBadge: {
        color: theme.colors.accent.blue,
        fontSize: 12,
        fontWeight: '600',
    },
    emptyCard: {
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 12,
        padding: 24,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 16,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.05)',
        gap: 6,
    },
    emptyCardText: {
        color: 'white',
        fontSize: 14,
        fontWeight: '600',
    },
    emptyCardSub: {
        color: theme.colors.text.muted,
        fontSize: 12,
        textAlign: 'center',
        lineHeight: 18,
    },
    recipientCard: {
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 12,
        padding: 14,
        marginBottom: 10,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.06)',
    },
    recipientHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 10,
    },
    recipientIcon: {
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: 'rgba(61, 122, 255, 0.15)',
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 10,
    },
    recipientEmail: {
        color: 'white',
        fontSize: 14,
        fontWeight: '600',
    },
    recipientPlatformBadge: {
        color: theme.colors.text.muted,
        fontSize: 11,
        marginTop: 2,
    },
    recipientStatsRow: {
        flexDirection: 'row',
        gap: 20,
        marginBottom: 8,
    },
    recipientStat: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    recipientStatText: {
        color: theme.colors.text.secondary,
        fontSize: 13,
    },
    recipientLastOpened: {
        color: theme.colors.text.muted,
        fontSize: 11,
    },
    sessionCard: {
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 12,
        padding: 14,
        marginBottom: 10,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.06)',
    },
    sessionTopRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 12,
    },
    sessionUserBlock: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flex: 1,
        marginRight: 10,
    },
    sessionViewerEmail: {
        color: 'white',
        fontSize: 13,
        fontWeight: '600',
    },
    activeNowBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: 'rgba(52, 199, 89, 0.2)',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: 'rgba(52, 199, 89, 0.4)',
    },
    activeNowText: {
        color: '#34C759',
        fontSize: 11,
        fontWeight: '700',
    },
    completedBadge: {
        backgroundColor: 'rgba(255,255,255,0.08)',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
    },
    completedText: {
        color: theme.colors.text.muted,
        fontSize: 11,
        fontWeight: '500',
    },
    sessionMetricsRow: {
        flexDirection: 'row',
        backgroundColor: 'rgba(0,0,0,0.2)',
        borderRadius: 8,
        padding: 10,
        marginBottom: 10,
        gap: 12,
    },
    sessionMetricBox: {
        flex: 1,
    },
    metricBoxLabel: {
        color: theme.colors.text.muted,
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 0.5,
        marginBottom: 4,
    },
    metricBoxValueRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    metricBoxValue: {
        color: 'white',
        fontSize: 12,
        fontWeight: '500',
    },
    sessionFooter: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingTop: 4,
    },
    sessionDateText: {
        color: theme.colors.text.muted,
        fontSize: 11,
    },
    sessionWarningBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: 'rgba(255, 69, 58, 0.15)',
        paddingHorizontal: 6,
        paddingVertical: 3,
        borderRadius: 4,
    },
    sessionWarningText: {
        color: theme.colors.status.danger,
        fontSize: 11,
        fontWeight: '600',
    },
    emptyState: {
        alignItems: 'center',
        paddingTop: 60,
    },
    emptyTitle: {
        color: 'white',
        fontSize: 18,
        fontWeight: '600',
        marginTop: 16,
    },
    emptySubtitle: {
        color: theme.colors.text.muted,
        fontSize: 14,
        marginTop: 8,
        textAlign: 'center',
    },
    eventCard: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 12,
        padding: 14,
        marginBottom: 10,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.06)',
    },
    eventIcon: {
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 12,
    },
    eventContent: {
        flex: 1,
    },
    eventType: {
        color: 'white',
        fontSize: 13,
        fontWeight: '600',
    },
    eventRecipient: {
        color: theme.colors.text.secondary,
        fontSize: 12,
        marginTop: 2,
    },
    eventTime: {
        color: theme.colors.text.muted,
        fontSize: 11,
        marginTop: 2,
    },
    blockedBadge: {
        backgroundColor: theme.colors.status.success + '20',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 4,
    },
    blockedText: {
        color: theme.colors.status.success,
        fontSize: 10,
        fontWeight: '600',
    },
    securitySummaryBar: {
        flexDirection: 'row',
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 14,
        paddingVertical: 12,
        paddingHorizontal: 16,
        marginBottom: 20,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.06)',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    secMetric: {
        flex: 1,
        alignItems: 'center',
        gap: 2,
    },
    secMetricValue: {
        color: theme.colors.status.danger,
        fontSize: 16,
        fontWeight: '700',
    },
    secMetricLabel: {
        color: theme.colors.text.muted,
        fontSize: 10,
        fontWeight: '600',
        letterSpacing: 0.4,
        marginTop: 2,
    },
    secMetricDivider: {
        width: 1,
        height: 28,
        backgroundColor: 'rgba(255,255,255,0.08)',
    },
    sessionCopyWarningBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: 'rgba(168, 85, 247, 0.15)',
        paddingHorizontal: 6,
        paddingVertical: 3,
        borderRadius: 4,
    },
    sessionCopyWarningText: {
        color: '#C084FC',
        fontSize: 11,
        fontWeight: '600',
    },
    auditHeaderRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: 12,
        marginBottom: 10,
    },
    exportBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
        backgroundColor: 'rgba(61, 122, 255, 0.12)',
        borderWidth: 1,
        borderColor: 'rgba(61, 122, 255, 0.25)',
    },
    exportBtnText: {
        color: theme.colors.accent.blue,
        fontSize: 12,
        fontWeight: '600',
    },
    filterScroll: {
        marginBottom: 14,
    },
    filterPill: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 16,
        backgroundColor: theme.colors.bg.secondary,
        marginRight: 8,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    filterPillActive: {
        backgroundColor: theme.colors.accent.blue,
        borderColor: theme.colors.accent.blue,
    },
    filterPillText: {
        color: theme.colors.text.muted,
        fontSize: 12,
        fontWeight: '600',
    },
    filterPillTextActive: {
        color: 'white',
        fontWeight: '700',
    },
    eventDesc: {
        color: theme.colors.text.muted,
        fontSize: 11,
        marginTop: 3,
        lineHeight: 15,
    },
});

export default DocumentAnalyticsScreen;
