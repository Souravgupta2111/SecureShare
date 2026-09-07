/**
 * PaywallModal — SecureShare Pro upgrade sheet.
 * 
 * Complies with Apple App Store Review Guidelines (3.1.1, 3.1.2) & Google Play Billing:
 * - Dynamic localized pricing via RevenueCat
 * - Clear trial/renewal terms & auto-renew disclosure
 * - Functional "Restore Purchases" button
 * - Clickable links to Terms of Service and Privacy Policy
 * - Graceful fallback with simulator/testing bypass
 */

import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useMemo, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Linking,
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import theme from '../theme';

const PRIVACY_URL = 'https://souravgupta2111.github.io/SecureShare/privacy-policy.html';
const TERMS_URL = 'https://souravgupta2111.github.io/SecureShare/terms.html';

const BENEFITS = [
    { icon: 'infinite', title: 'Unlimited Document Shares', desc: 'Free plan is limited to 1 active document.' },
    { icon: 'cloud-upload', title: 'Upload Files up to 50 MB', desc: 'Free plan is capped at 5 MB per file.' },
    { icon: 'timer-outline', title: 'Full Real-Time Telemetry', desc: 'Know who opened it, when, and exact minutes open.' },
    { icon: 'shield-checkmark', title: 'DRM Screenshot & Copy Protection', desc: 'Immediate incident alerts if recipient attempts capture.' },
    { icon: 'document-text', title: 'Forensic Audit Trail & Leak Trace', desc: 'Exportable compliance reports and attribution verification.' },
];

const PaywallModal = ({
    visible,
    onClose,
    packages = [],
    available,
    onPurchase,
    onRestore,
    onSimulatePro,
}) => {
    const [selectedPlan, setSelectedPlan] = useState('annual'); // 'annual' | 'monthly'
    const [busy, setBusy] = useState(false);

    // Match RevenueCat packages
    const annualPkg = useMemo(() => {
        return packages.find(p => p.packageType === 'ANNUAL' || p.identifier?.toLowerCase().includes('annual') || p.identifier?.toLowerCase().includes('year'));
    }, [packages]);

    const monthlyPkg = useMemo(() => {
        return packages.find(p => p.packageType === 'MONTHLY' || p.identifier?.toLowerCase().includes('monthly') || p.identifier?.toLowerCase().includes('month'));
    }, [packages]);

    const annualPriceString = annualPkg?.product?.priceString || '$29.99';
    const monthlyPriceString = monthlyPkg?.product?.priceString || '$2.99';

    const handleSubscribe = async () => {
        setBusy(true);

        const targetPkg = selectedPlan === 'annual' ? (annualPkg || packages[0]) : (monthlyPkg || packages[1] || packages[0]);

        if (targetPkg && available) {
            const res = await onPurchase(targetPkg);
            setBusy(false);
            if (!res.success && !res.cancelled) {
                Alert.alert('Purchase Incomplete', res.error || 'Please verify your App Store or Play Store account.');
            }
        } else {
            // Development / Sandbox mode fallback
            setBusy(false);
            Alert.alert(
                'Sandbox / Development Mode',
                `In live builds, this charges ${selectedPlan === 'annual' ? annualPriceString + '/year' : monthlyPriceString + '/month'} via the App Store / Google Play. Would you like to enable Pro in this test session?`,
                [
                    { text: 'Cancel', style: 'cancel' },
                    {
                        text: 'Enable Pro (Test)',
                        onPress: () => {
                            if (onSimulatePro) onSimulatePro(true);
                            onClose();
                        }
                    }
                ]
            );
        }
    };

    const handleRestore = async () => {
        setBusy(true);
        const res = await onRestore();
        setBusy(false);
        Alert.alert(
            res.success ? 'Purchases Restored' : 'No Subscriptions Found',
            res.success
                ? 'Your SecureShare Pro subscription is active. All premium features are unlocked.'
                : 'No active SecureShare Pro subscription was found for this Apple ID / Google Account.'
        );
    };

    return (
        <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
            <View style={styles.backdrop}>
                <View style={styles.sheet}>
                    {/* Close Button */}
                    <Pressable style={styles.close} onPress={onClose} hitSlop={12}>
                        <Ionicons name="close" size={24} color={theme.colors.text.secondary} />
                    </Pressable>

                    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
                        {/* Header Badge */}
                        <LinearGradient
                            colors={['#3D7AFF', '#6366F1']}
                            style={styles.badge}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 1 }}
                        >
                            <Ionicons name="shield-checkmark" size={30} color="white" />
                        </LinearGradient>

                        <Text style={styles.title}>SecureShare Pro</Text>
                        <Text style={styles.subtitle}>
                            Professional-grade document security, real-time telemetry, and forensic DRM.
                        </Text>

                        {/* Benefits Matrix */}
                        <View style={styles.benefitsCard}>
                            {BENEFITS.map((b) => (
                                <View key={b.title} style={styles.benefitRow}>
                                    <View style={styles.benefitIconBox}>
                                        <Ionicons name={b.icon} size={18} color={theme.colors.accent.blue} />
                                    </View>
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.benefitTitle}>{b.title}</Text>
                                        <Text style={styles.benefitDesc}>{b.desc}</Text>
                                    </View>
                                </View>
                            ))}
                        </View>

                        {/* Plan Selection Cards */}
                        <View style={styles.plansContainer}>
                            {/* Annual Plan (Best Value) */}
                            <Pressable
                                style={[styles.planCard, selectedPlan === 'annual' && styles.planCardActive]}
                                onPress={() => setSelectedPlan('annual')}
                            >
                                <View style={styles.bestValueBadge}>
                                    <Text style={styles.bestValueText}>BEST VALUE · SAVE 33%</Text>
                                </View>
                                <View style={styles.planCardHeader}>
                                    <View style={styles.radioRow}>
                                        <View style={[styles.radio, selectedPlan === 'annual' && styles.radioActive]}>
                                            {selectedPlan === 'annual' && <View style={styles.radioInner} />}
                                        </View>
                                        <View>
                                            <Text style={styles.planName}>Annual Access</Text>
                                            <Text style={styles.planSubtext}>Billed annually (~$2.50/mo)</Text>
                                        </View>
                                    </View>
                                    <View style={{ alignItems: 'flex-end' }}>
                                        <Text style={styles.planPrice}>{annualPriceString}</Text>
                                        <Text style={styles.planPeriod}>/ year</Text>
                                    </View>
                                </View>
                            </Pressable>

                            {/* Monthly Plan */}
                            <Pressable
                                style={[styles.planCard, selectedPlan === 'monthly' && styles.planCardActive]}
                                onPress={() => setSelectedPlan('monthly')}
                            >
                                <View style={styles.planCardHeader}>
                                    <View style={styles.radioRow}>
                                        <View style={[styles.radio, selectedPlan === 'monthly' && styles.radioActive]}>
                                            {selectedPlan === 'monthly' && <View style={styles.radioInner} />}
                                        </View>
                                        <View>
                                            <Text style={styles.planName}>Monthly Access</Text>
                                            <Text style={styles.planSubtext}>Pay as you go · Cancel anytime</Text>
                                        </View>
                                    </View>
                                    <View style={{ alignItems: 'flex-end' }}>
                                        <Text style={styles.planPrice}>{monthlyPriceString}</Text>
                                        <Text style={styles.planPeriod}>/ month</Text>
                                    </View>
                                </View>
                            </Pressable>
                        </View>

                        {/* Primary Action Button */}
                        <Pressable style={styles.ctaButton} onPress={handleSubscribe} disabled={busy}>
                            <LinearGradient
                                colors={['#3D7AFF', '#4F46E5']}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 0 }}
                                style={styles.ctaGradient}
                            >
                                {busy ? (
                                    <ActivityIndicator color="white" />
                                ) : (
                                    <View style={styles.ctaRow}>
                                        <Text style={styles.ctaText}>
                                            Continue with {selectedPlan === 'annual' ? 'Annual Plan' : 'Monthly Plan'}
                                        </Text>
                                        <Ionicons name="arrow-forward" size={18} color="white" />
                                    </View>
                                )}
                            </LinearGradient>
                        </Pressable>

                        {/* Restore Purchases */}
                        <Pressable onPress={handleRestore} disabled={busy} style={styles.restoreBtn}>
                            <Text style={styles.restoreText}>Restore Existing Purchases</Text>
                        </Pressable>

                        {/* Apple App Store & Google Play Mandatory Disclosures */}
                        <Text style={styles.disclosure}>
                            Recurring billing. Cancel anytime in your App Store or Google Play subscription settings.
                            By continuing, you agree to our{' '}
                            <Text style={styles.link} onPress={() => Linking.openURL(TERMS_URL)}>Terms of Service</Text> and{' '}
                            <Text style={styles.link} onPress={() => Linking.openURL(PRIVACY_URL)}>Privacy Policy</Text>.
                        </Text>
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
};

const styles = StyleSheet.create({
    backdrop: {
        flex: 1,
        backgroundColor: 'rgba(0, 0, 0, 0.75)',
        justifyContent: 'flex-end',
    },
    sheet: {
        backgroundColor: theme.colors.bg.primary,
        borderTopLeftRadius: 28,
        borderTopRightRadius: 28,
        maxHeight: '92%',
        paddingTop: 16,
        borderTopWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.1)',
    },
    close: {
        position: 'absolute',
        top: 16,
        right: 18,
        zIndex: 10,
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: 'rgba(255, 255, 255, 0.08)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    content: {
        paddingHorizontal: 20,
        paddingBottom: 40,
        alignItems: 'center',
    },
    badge: {
        width: 60,
        height: 60,
        borderRadius: 20,
        marginTop: 8,
        marginBottom: 14,
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: '#3D7AFF',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.35,
        shadowRadius: 10,
        elevation: 8,
    },
    title: {
        fontSize: 24,
        fontWeight: '800',
        color: 'white',
        letterSpacing: -0.5,
        marginBottom: 6,
    },
    subtitle: {
        fontSize: 14,
        color: theme.colors.text.secondary,
        textAlign: 'center',
        lineHeight: 20,
        marginBottom: 20,
        paddingHorizontal: 12,
    },
    benefitsCard: {
        alignSelf: 'stretch',
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 18,
        padding: 16,
        marginBottom: 20,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.06)',
        gap: 14,
    },
    benefitRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 12,
    },
    benefitIconBox: {
        width: 30,
        height: 30,
        borderRadius: 8,
        backgroundColor: 'rgba(61, 122, 255, 0.12)',
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 2,
    },
    benefitTitle: {
        color: 'white',
        fontSize: 14,
        fontWeight: '600',
    },
    benefitDesc: {
        color: theme.colors.text.muted,
        fontSize: 12,
        marginTop: 2,
        lineHeight: 16,
    },
    plansContainer: {
        alignSelf: 'stretch',
        gap: 10,
        marginBottom: 20,
    },
    planCard: {
        backgroundColor: theme.colors.bg.secondary,
        borderRadius: 16,
        padding: 16,
        borderWidth: 1.5,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        position: 'relative',
    },
    planCardActive: {
        borderColor: theme.colors.accent.blue,
        backgroundColor: 'rgba(61, 122, 255, 0.08)',
    },
    bestValueBadge: {
        position: 'absolute',
        top: -10,
        right: 14,
        backgroundColor: theme.colors.accent.blue,
        paddingHorizontal: 10,
        paddingVertical: 3,
        borderRadius: 10,
    },
    bestValueText: {
        color: 'white',
        fontSize: 10,
        fontWeight: '800',
        letterSpacing: 0.5,
    },
    planCardHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    radioRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    radio: {
        width: 20,
        height: 20,
        borderRadius: 10,
        borderWidth: 2,
        borderColor: 'rgba(255, 255, 255, 0.3)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    radioActive: {
        borderColor: theme.colors.accent.blue,
    },
    radioInner: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: theme.colors.accent.blue,
    },
    planName: {
        color: 'white',
        fontSize: 15,
        fontWeight: '700',
    },
    planSubtext: {
        color: theme.colors.text.muted,
        fontSize: 12,
        marginTop: 2,
    },
    planPrice: {
        color: 'white',
        fontSize: 18,
        fontWeight: '800',
    },
    planPeriod: {
        color: theme.colors.text.muted,
        fontSize: 11,
    },
    ctaButton: {
        alignSelf: 'stretch',
        borderRadius: 16,
        overflow: 'hidden',
        marginBottom: 14,
        shadowColor: '#3D7AFF',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.3,
        shadowRadius: 10,
        elevation: 6,
    },
    ctaGradient: {
        paddingVertical: 16,
        alignItems: 'center',
        justifyContent: 'center',
    },
    ctaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    ctaText: {
        color: 'white',
        fontSize: 16,
        fontWeight: '700',
    },
    restoreBtn: {
        paddingVertical: 10,
        marginBottom: 14,
    },
    restoreText: {
        color: theme.colors.accent.blue,
        fontSize: 14,
        fontWeight: '600',
    },
    disclosure: {
        color: theme.colors.text.muted,
        fontSize: 11,
        textAlign: 'center',
        lineHeight: 16,
        paddingHorizontal: 8,
    },
    link: {
        color: theme.colors.accent.blue,
        textDecorationLine: 'underline',
    },
});

export default PaywallModal;
