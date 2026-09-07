import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AnimatedHeader from '../components/AnimatedHeader';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import theme from '../theme';
import * as storage from '../utils/storage';

const FILTERS = ['All', 'Screenshots', 'Recordings', 'Copy Attempts'];

const SecurityLogScreen = ({ navigation }) => {
    const [events, setEvents] = useState([]);
    const [filter, setFilter] = useState('All');
    const [isLive, setIsLive] = useState(false);
    const insets = useSafeAreaInsets();
    const { user } = useAuth();
    const realtimeChannelRef = useRef(null);

    /**
     * Fetch cloud security events for ALL documents owned by the current user.
     * Uses the RLS policy "Owners view security events for their docs" which
     * matches `document_id IS NOT NULL AND is_document_owner(document_id)`.
     */
    const fetchCloudEvents = async () => {
        if (!user?.id) return [];
        try {
            // Get owner's document IDs first
            const { data: docs } = await supabase
                .from('documents')
                .select('id, filename')
                .eq('owner_id', user.id);

            if (!docs || docs.length === 0) return [];
            const docIds = docs.map(d => d.id);
            const docNameMap = docs.reduce((m, d) => { m[d.id] = d.filename; return m; }, {});

            const { data, error } = await supabase
                .from('security_events')
                .select('*')
                .in('document_id', docIds)
                .order('created_at', { ascending: false })
                .limit(100);

            if (error) {
                console.warn('[SecurityLog] Cloud fetch error:', error.message);
                return [];
            }
            return (data || []).map(e => ({
                id: e.id,
                eventType: e.event_type,
                timestamp: new Date(e.created_at).getTime(),
                documentUUID: e.document_id,
                documentFilename: docNameMap[e.document_id] || e.meta?.document_filename || e.document_id?.substring(0, 8) || 'Document',
                recipientEmail: e.meta?.recipient_email || e.meta?.viewerEmail || 'Unknown',
                blocked: e.meta?.blocked || false,
                platform: e.meta?.platform,
                isCloud: true,
            }));
        } catch (e) {
            console.warn('[SecurityLog] Cloud fetch exception:', e?.message);
            return [];
        }
    };

    const loadEvents = useCallback(async () => {
        // Fetch both local and cloud events in parallel
        const [localEvents, cloudEvents] = await Promise.all([
            storage.getAllSecurityEvents(),
            fetchCloudEvents(),
        ]);

        // Merge and deduplicate (prefer cloud version if same id)
        const cloudIds = new Set(cloudEvents.map(e => e.id));
        const uniqueLocal = localEvents.filter(e => !cloudIds.has(e.id));
        const merged = [...cloudEvents, ...uniqueLocal];

        // Sort newest first
        merged.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        setEvents(merged);
    }, [user?.id]);

    useFocusEffect(
        useCallback(() => {
            loadEvents();
        }, [loadEvents])
    );

    // Subscribe to Realtime security events for owner's documents
    useEffect(() => {
        if (!user?.id) return;

        const channel = supabase
            .channel('owner_security_events')
            .on(
                'postgres_changes',
                {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'security_events',
                },
                (payload) => {
                    // A new security event was inserted — re-fetch to get the
                    // full merged list (RLS ensures we only see our own docs).
                    console.log('[SecurityLog] Realtime event:', payload.new?.event_type);
                    loadEvents();
                }
            )
            .subscribe((status) => {
                setIsLive(status === 'SUBSCRIBED');
            });

        realtimeChannelRef.current = channel;

        return () => {
            if (realtimeChannelRef.current) {
                realtimeChannelRef.current.unsubscribe();
                realtimeChannelRef.current = null;
            }
            setIsLive(false);
        };
    }, [user?.id, loadEvents]);

    const filteredEvents = events.filter(e => {
        if (filter === 'All') return true;
        if (filter === 'Screenshots') return e.eventType === 'screenshot';
        if (filter === 'Recordings') return e.eventType === 'screen_recording';
        if (filter === 'Copy Attempts') return e.eventType === 'copy_attempt';
        return true;
    });

    const getEventMeta = (type) => {
        if (type === 'screenshot') return { color: theme.colors.status.danger, label: 'Screenshot Detected' };
        if (type === 'screen_recording') return { color: theme.colors.status.warning, label: 'Screen Recording Detected' };
        return { color: theme.colors.status.purple, label: 'Copy Attempt Blocked' };
    };

    const formatTime = (ts) => {
        const d = new Date(ts);
        const now = new Date();
        const isToday = d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
        const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

        if (isToday) return `Today ${timeStr}`;
        return `${d.toLocaleDateString()} ${timeStr}`;
    };

    const renderItem = ({ item }) => {
        const meta = getEventMeta(item.eventType);
        return (
            <View style={styles.eventRow}>
                {/* Timeline dot */}
                <View style={[styles.timelineDot, { backgroundColor: meta.color, shadowColor: meta.color }]} />

                <View style={styles.card}>
                    <View style={styles.cardHeader}>
                        <Text style={styles.cardTitle}>{meta.label}</Text>
                        <Text style={styles.cardTime}>{formatTime(item.timestamp)}</Text>
                    </View>
                    <Text style={styles.cardDoc}>{item.documentFilename}</Text>
                    <View style={styles.cardFooter}>
                        <Text style={styles.cardUser}>{item.recipientEmail}</Text>
                        {item.isCloud && (
                            <View style={styles.cloudBadge}>
                                <Text style={styles.cloudBadgeText}>Remote</Text>
                            </View>
                        )}
                    </View>
                </View>
            </View>
        );
    };

    return (
        <View style={[styles.container, { paddingTop: Math.max(insets.top, 20) }]}>
            <AnimatedHeader title="Security Log" showBack={false} />

            {/* Filters + Live indicator */}
            <View style={styles.filterRow}>
                <View style={styles.filterContainer}>
                    <FlatList
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        data={FILTERS}
                        keyExtractor={i => i}
                        contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}
                        renderItem={({ item }) => {
                            const isActive = filter === item;
                            return (
                                <Pressable
                                    style={[styles.filterPill, isActive && styles.filterPillActive]}
                                    onPress={() => setFilter(item)}
                                >
                                    <Text style={[styles.filterText, isActive && { color: 'white' }]}>{item}</Text>
                                </Pressable>
                            );
                        }}
                    />
                </View>
                {isLive && (
                    <View style={styles.liveBadge}>
                        <View style={styles.liveDot} />
                        <Text style={styles.liveText}>LIVE</Text>
                    </View>
                )}
            </View>

            {/* Timeline */}
            <View style={styles.listContainer}>
                {filteredEvents.length === 0 ? (
                    <View style={styles.emptyContainer}>
                        <Pressable style={styles.emptyIcon}>
                            <Text style={{ fontSize: 50 }}>🛡️</Text>
                        </Pressable>
                        <Text style={styles.emptyTitle}>All Clear</Text>
                        <Text style={styles.emptySub}>No security events detected</Text>
                    </View>
                ) : (
                    <View style={{ flex: 1 }}>
                        {/* Vertical Line */}
                        <View style={styles.verticalLine} />

                        <FlatList
                            data={filteredEvents}
                            renderItem={renderItem}
                            keyExtractor={(item, index) => item.id || `local-${index}`}
                            contentContainerStyle={{ paddingBottom: 20, paddingTop: 10 }}
                        />
                    </View>
                )}
            </View>
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: theme.colors.bg.primary,
    },
    filterRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 6,
        marginBottom: 8,
    },
    filterContainer: {
        flex: 1,
        height: 50,
        justifyContent: 'center',
    },
    filterPill: {
        backgroundColor: theme.colors.bg.secondary,
        height: 40,
        paddingHorizontal: 16,
        borderRadius: 20,
        borderWidth: 1,
        borderColor: theme.colors.border.light,
        alignItems: 'center',
        justifyContent: 'center',
    },
    filterPillActive: {
        backgroundColor: theme.colors.accent.blue,
        borderColor: theme.colors.accent.blue,
    },
    filterText: {
        color: theme.colors.text.secondary,
        fontSize: 14,
        fontWeight: '500',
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
        marginRight: 16,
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
    listContainer: {
        flex: 1,
    },
    verticalLine: {
        position: 'absolute',
        left: 20,
        top: 0, bottom: 0,
        width: 2,
        backgroundColor: 'rgba(255,255,255,0.08)',
    },
    eventRow: {
        marginBottom: 16,
        position: 'relative',
    },
    timelineDot: {
        position: 'absolute',
        left: 12,
        top: 24,
        width: 10, height: 10,
        borderRadius: 5,
        shadowOffset: { width: 0, height: 0 },
        shadowOpacity: 0.6,
        shadowRadius: 8,
        elevation: 4,
        zIndex: 2,
    },
    card: {
        marginLeft: 44,
        marginRight: 16,
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 12,
        padding: 16,
    },
    cardHeader: {
        flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4,
    },
    cardTitle: {
        color: 'white', fontSize: 14, fontWeight: '600',
    },
    cardTime: {
        color: theme.colors.text.muted, fontSize: 11,
    },
    cardDoc: {
        color: theme.colors.text.secondary, fontSize: 13, marginBottom: 4,
    },
    cardFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    cardUser: {
        color: theme.colors.text.muted, fontSize: 12,
        flex: 1,
    },
    cloudBadge: {
        backgroundColor: 'rgba(61, 122, 255, 0.15)',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
    },
    cloudBadgeText: {
        color: theme.colors.accent.blue,
        fontSize: 10,
        fontWeight: '600',
    },
    emptyContainer: {
        flex: 1, alignItems: 'center', justifyContent: 'center',
    },
    emptyTitle: {
        color: 'white', fontSize: 18, fontWeight: '600', marginTop: 16,
    },
    emptySub: {
        color: theme.colors.text.muted, fontSize: 14, marginTop: 4,
    }
});

export default SecurityLogScreen;
