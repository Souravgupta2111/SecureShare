/**
 * End-to-End Sharing & Telemetry Flow Verification
 * 
 * Verifies that when a document is shared to an email recipient:
 * 1. The sharer can see that the recipient opened it (status & timestamp).
 * 2. The sharer can see how many times the recipient opened it (openCount / totalViews).
 * 3. The sharer can see how many total minutes/seconds the recipient viewed it.
 * 4. The sharer can see if the recipient tried to take screenshots.
 * 5. The sharer can see if the recipient tried to copy-paste (blocked attempt).
 * 6. The sharer has access to every log in a unified chronological forensic audit trail.
 */

/* eslint-disable no-undef */
jest.mock('@supabase/supabase-js', () => {
    const mockSessions = [];
    const mockSecurityEvents = [];
    const mockGrants = [];

    const mockClient = {
        auth: {
            getUser: jest.fn(() => Promise.resolve({ data: { user: { id: 'owner-uuid' } } })),
            getSession: jest.fn(() => Promise.resolve({ data: { session: null } })),
        },
        from: jest.fn((table) => {
            if (table === 'document_analytics') {
                return {
                    insert: jest.fn((payload) => {
                        const row = {
                            id: `analytics_${mockSessions.length + 1}`,
                            ...payload,
                            created_at: payload.view_start || new Date().toISOString(),
                            duration_seconds: payload.duration_seconds || 0,
                            screenshot_attempts: payload.screenshot_attempts || 0,
                            copy_attempts: payload.copy_attempts || 0,
                        };
                        mockSessions.push(row);
                        return {
                            select: () => ({
                                single: () => Promise.resolve({ data: row, error: null }),
                            }),
                        };
                    }),
                    select: jest.fn(() => ({
                        eq: jest.fn((field, value) => ({
                            order: jest.fn(() => Promise.resolve({
                                data: [...mockSessions.filter(s => s[field] === value)],
                                error: null,
                            })),
                        })),
                    })),
                    update: jest.fn((updates) => ({
                        eq: jest.fn((field, value) => {
                            const target = mockSessions.find(s => s[field] === value);
                            if (target) {
                                Object.assign(target, updates);
                            }
                            return Promise.resolve({ data: target, error: null });
                        }),
                    })),
                };
            }

            if (table === 'security_events') {
                return {
                    insert: jest.fn((payload) => {
                        const row = {
                            id: `sec_${mockSecurityEvents.length + 1}`,
                            ...payload,
                            created_at: new Date().toISOString(),
                        };
                        mockSecurityEvents.push(row);
                        return Promise.resolve({ data: row, error: null });
                    }),
                    select: jest.fn(() => ({
                        eq: jest.fn((field, value) => ({
                            order: jest.fn(() => Promise.resolve({
                                data: [...mockSecurityEvents.filter(e => e[field] === value)],
                                error: null,
                            })),
                        })),
                    })),
                };
            }

            if (table === 'access_grants') {
                return {
                    select: jest.fn(() => ({
                        eq: jest.fn((field, value) => ({
                            order: jest.fn(() => Promise.resolve({
                                data: [...mockGrants.filter(g => g[field] === value)],
                                error: null,
                            })),
                        })),
                    })),
                };
            }

            return {};
        }),
        rpc: jest.fn((proc, args) => {
            if (proc === 'record_security_incident') {
                const { p_document_id, p_session_id, p_event_type, p_recipient_email, p_platform, p_blocked, p_meta } = args;
                const secRow = {
                    id: `sec_rpc_${mockSecurityEvents.length + 1}`,
                    document_id: p_document_id,
                    event_type: p_event_type,
                    user_id: null,
                    created_at: new Date().toISOString(),
                    meta: {
                        recipient_email: p_recipient_email,
                        session_id: p_session_id,
                        platform: p_platform,
                        blocked: p_blocked,
                        ...(p_meta || {}),
                    },
                };
                mockSecurityEvents.push(secRow);

                const targetSession = mockSessions.find(s => s.session_id === p_session_id);
                if (targetSession) {
                    if (p_event_type === 'screenshot') {
                        targetSession.screenshot_attempts = (targetSession.screenshot_attempts || 0) + 1;
                    } else if (p_event_type === 'copy_attempt' || p_event_type === 'copy') {
                        targetSession.copy_attempts = (targetSession.copy_attempts || 0) + 1;
                    }
                }
                return Promise.resolve({ data: { success: true }, error: null });
            }

            if (proc === 'record_view_heartbeat') {
                const { p_session_id, p_duration_seconds } = args;
                const target = mockSessions.find(s => s.session_id === p_session_id);
                if (target) {
                    target.duration_seconds = p_duration_seconds;
                    target.updated_at = new Date().toISOString();
                }
                return Promise.resolve({ data: null, error: null });
            }

            if (proc === 'increment_screenshot_count') {
                const { p_session_id } = args;
                const target = mockSessions.find(s => s.session_id === p_session_id);
                if (target) {
                    target.screenshot_attempts = (target.screenshot_attempts || 0) + 1;
                }
                return Promise.resolve({ data: null, error: null });
            }

            if (proc === 'increment_copy_count') {
                const { p_session_id } = args;
                const target = mockSessions.find(s => s.session_id === p_session_id);
                if (target) {
                    target.copy_attempts = (target.copy_attempts || 0) + 1;
                }
                return Promise.resolve({ data: null, error: null });
            }

            return Promise.resolve({ data: null, error: null });
        }),
        _state: {
            mockSessions,
            mockSecurityEvents,
            mockGrants,
        }
    };

    return {
        createClient: jest.fn(() => mockClient),
    };
});

import {
    startViewSession,
    updateViewDuration,
    recordSecurityIncident,
    getDocumentAnalyticsSummary,
    getDocumentAuditTrail,
    supabase,
} from '../lib/supabase';

describe('End-to-End Sharing & Telemetry Tracking', () => {
    const DOCUMENT_ID = 'test-doc-uuid-999';
    const RECIPIENT_EMAIL = 'recipient.bob@example.com';
    const SESSION_1_ID = 'session_bob_view_1';
    const SESSION_2_ID = 'session_bob_view_2';

    const { mockSessions, mockSecurityEvents, mockGrants } = supabase._state;

    beforeEach(() => {
        mockSessions.length = 0;
        mockSecurityEvents.length = 0;
        mockGrants.length = 0;

        // Populate initial grant
        mockGrants.push({
            id: 'grant-uuid-1',
            document_id: DOCUMENT_ID,
            recipient_email: RECIPIENT_EMAIL,
            status: 'active',
            created_at: new Date(Date.now() - 3600000).toISOString(),
        });
    });

    it('Scenario 1: Sharer can see that the recipient has opened the document', async () => {
        // Recipient opens the document
        const { data, error } = await startViewSession({
            documentId: DOCUMENT_ID,
            viewerEmail: RECIPIENT_EMAIL,
            sessionId: SESSION_1_ID,
            platform: 'ios',
            accessMethod: 'shared_with_me',
            totalPages: 1,
        });

        expect(error).toBeNull();
        expect(data).toBeDefined();

        // Sharer checks summary
        const { data: summary } = await getDocumentAnalyticsSummary(DOCUMENT_ID);

        expect(summary.totalViews).toBe(1);
        expect(summary.uniqueViewers).toBe(1);
        expect(summary.sessions.length).toBe(1);
        expect(summary.sessions[0].viewer_email).toBe(RECIPIENT_EMAIL);
        expect(summary.sessions[0].platform).toBe('ios');
        expect(summary.sessions[0].access_method).toBe('shared_with_me');
        expect(summary.sessions[0].view_start).toBeDefined();
    });

    it('Scenario 2: Sharer can see how many times the recipient opened it', async () => {
        // Session 1: Recipient opens first time
        await startViewSession({
            documentId: DOCUMENT_ID,
            viewerEmail: RECIPIENT_EMAIL,
            sessionId: SESSION_1_ID,
            platform: 'ios',
            accessMethod: 'shared_with_me',
        });

        // Session 2: Recipient opens second time later
        await startViewSession({
            documentId: DOCUMENT_ID,
            viewerEmail: RECIPIENT_EMAIL,
            sessionId: SESSION_2_ID,
            platform: 'android',
            accessMethod: 'direct_link',
        });

        const { data: summary } = await getDocumentAnalyticsSummary(DOCUMENT_ID);

        // Verified: Sharer sees total open count = 2
        expect(summary.totalViews).toBe(2);
        expect(summary.sessions.length).toBe(2);

        // Grouped per recipient
        const recipientOpens = summary.sessions.filter(s => s.viewer_email === RECIPIENT_EMAIL).length;
        expect(recipientOpens).toBe(2);
    });

    it('Scenario 3: Sharer can see how many total minutes/seconds the recipient viewed it', async () => {
        // Session 1: Opened for 185 seconds (~3 minutes 5 seconds)
        await startViewSession({
            documentId: DOCUMENT_ID,
            viewerEmail: RECIPIENT_EMAIL,
            sessionId: SESSION_1_ID,
            platform: 'ios',
        });
        await updateViewDuration(SESSION_1_ID, 185);

        // Session 2: Opened for 240 seconds (4 minutes)
        await startViewSession({
            documentId: DOCUMENT_ID,
            viewerEmail: RECIPIENT_EMAIL,
            sessionId: SESSION_2_ID,
            platform: 'ios',
        });
        await updateViewDuration(SESSION_2_ID, 240);

        const { data: summary } = await getDocumentAnalyticsSummary(DOCUMENT_ID);

        // Total duration = 185 + 240 = 425 seconds (~7.08 minutes)
        expect(summary.totalDuration).toBe(425);
        expect(summary.avgDuration).toBe(Math.round(425 / 2));

        // Format into minutes/seconds like UI does
        const formatDuration = (sec) => {
            const m = Math.floor(sec / 60);
            const s = sec % 60;
            return m > 0 ? `${m}m ${s}s` : `${s}s`;
        };

        expect(formatDuration(summary.totalDuration)).toBe('7m 5s');
        const s1 = summary.sessions.find(s => s.session_id === SESSION_1_ID);
        const s2 = summary.sessions.find(s => s.session_id === SESSION_2_ID);
        expect(formatDuration(s1.duration_seconds)).toBe('3m 5s');
        expect(formatDuration(s2.duration_seconds)).toBe('4m 0s');
    });

    it('Scenario 4: Sharer can see if the recipient tried to take screenshots', async () => {
        await startViewSession({
            documentId: DOCUMENT_ID,
            viewerEmail: RECIPIENT_EMAIL,
            sessionId: SESSION_1_ID,
            platform: 'ios',
        });

        // Recipient attempts 2 screenshots during viewing
        await recordSecurityIncident({
            documentId: DOCUMENT_ID,
            sessionId: SESSION_1_ID,
            eventType: 'screenshot',
            recipientEmail: RECIPIENT_EMAIL,
            platform: 'ios',
            blocked: true,
        });

        await recordSecurityIncident({
            documentId: DOCUMENT_ID,
            sessionId: SESSION_1_ID,
            eventType: 'screenshot',
            recipientEmail: RECIPIENT_EMAIL,
            platform: 'ios',
            blocked: true,
        });

        const { data: summary } = await getDocumentAnalyticsSummary(DOCUMENT_ID);

        // Sharer can see exact screenshot count = 2
        expect(summary.totalScreenshots).toBe(2);
        expect(summary.sessions[0].screenshot_attempts).toBe(2);
    });

    it('Scenario 5: Sharer can see if the recipient tried to copy-paste', async () => {
        await startViewSession({
            documentId: DOCUMENT_ID,
            viewerEmail: RECIPIENT_EMAIL,
            sessionId: SESSION_1_ID,
            platform: 'android',
        });

        // Recipient attempts to copy protected document text 3 times
        await recordSecurityIncident({
            documentId: DOCUMENT_ID,
            sessionId: SESSION_1_ID,
            eventType: 'copy_attempt',
            recipientEmail: RECIPIENT_EMAIL,
            platform: 'android',
            blocked: true,
        });

        await recordSecurityIncident({
            documentId: DOCUMENT_ID,
            sessionId: SESSION_1_ID,
            eventType: 'copy_attempt',
            recipientEmail: RECIPIENT_EMAIL,
            platform: 'android',
            blocked: true,
        });

        await recordSecurityIncident({
            documentId: DOCUMENT_ID,
            sessionId: SESSION_1_ID,
            eventType: 'copy_attempt',
            recipientEmail: RECIPIENT_EMAIL,
            platform: 'android',
            blocked: true,
        });

        const { data: summary } = await getDocumentAnalyticsSummary(DOCUMENT_ID);

        // Sharer can see copy attempt count = 3
        expect(summary.totalCopyAttempts).toBe(3);
        expect(summary.sessions[0].copy_attempts).toBe(3);
    });

    it('Scenario 6: Sharer gets every log in a unified chronological forensic audit trail', async () => {
        // 1. Session start
        await startViewSession({
            documentId: DOCUMENT_ID,
            viewerEmail: RECIPIENT_EMAIL,
            sessionId: SESSION_1_ID,
            platform: 'ios',
            accessMethod: 'shared_with_me',
        });

        // 2. Reading duration
        await updateViewDuration(SESSION_1_ID, 120);

        // 3. Screenshot incident
        await recordSecurityIncident({
            documentId: DOCUMENT_ID,
            sessionId: SESSION_1_ID,
            eventType: 'screenshot',
            recipientEmail: RECIPIENT_EMAIL,
            platform: 'ios',
            blocked: true,
        });

        // 4. Copy attempt incident
        await recordSecurityIncident({
            documentId: DOCUMENT_ID,
            sessionId: SESSION_1_ID,
            eventType: 'copy_attempt',
            recipientEmail: RECIPIENT_EMAIL,
            platform: 'ios',
            blocked: true,
        });

        // Sharer retrieves the complete audit trail
        const { data: auditTrail, error } = await getDocumentAuditTrail(DOCUMENT_ID);

        expect(error).toBeNull();
        expect(auditTrail.length).toBeGreaterThanOrEqual(4);

        const types = auditTrail.map(t => t.type);
        expect(types).toContain('access_grant');
        expect(types).toContain('view_open');
        expect(types).toContain('screenshot');
        expect(types).toContain('copy_attempt');

        // Verify forensic audit details
        const openEvent = auditTrail.find(e => e.type === 'view_open');
        expect(openEvent.recipientEmail).toBe(RECIPIENT_EMAIL);
        expect(openEvent.platform).toBe('ios');

        const screenshotEvent = auditTrail.find(e => e.type === 'screenshot');
        expect(screenshotEvent.recipientEmail).toBe(RECIPIENT_EMAIL);
        expect(screenshotEvent.severity).toBe('critical');

        const copyEvent = auditTrail.find(e => e.type === 'copy_attempt');
        expect(copyEvent.recipientEmail).toBe(RECIPIENT_EMAIL);
        expect(copyEvent.blocked).toBe(true);

        // Check report generation
        const reportLines = [
            `SECURESHARE FORENSIC AUDIT REPORT`,
            `Document ID: ${DOCUMENT_ID}`,
            `Generated: ${new Date().toISOString()}`,
            `----------------------------------------`,
            ...auditTrail.map(event =>
                `[${new Date(event.timestamp).toISOString()}] [${event.type.toUpperCase()}] ${event.title} - ${event.recipientEmail} (${event.description})`
            ),
        ];
        const reportText = reportLines.join('\n');

        expect(reportText).toContain('SECURESHARE FORENSIC AUDIT REPORT');
        expect(reportText).toContain(RECIPIENT_EMAIL);
        expect(reportText).toContain('Screenshot Attempt');
        expect(reportText).toContain('Copy-Paste Attempt Blocked');
    });
});
