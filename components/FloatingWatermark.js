/**
 * Visible Watermark
 *
 * Two layers:
 *  - WatermarkBackground: exactly THREE extended diagonal watermark lines
 *    evenly spaced across the screen (top, center, bottom) for attribution +
 *    camera deterrence — lightweight and non-intrusive.
 *  - FloatingWatermark: a single subtle, slowly drifting attribution line that
 *    also shows the timestamp, so a photo of the screen captures live proof.
 */

import { memo, useEffect, useRef } from 'react';
import { Animated, Dimensions, StyleSheet, Text, View } from 'react-native';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

const shortTrk = (documentId) => (documentId ? String(documentId).substring(0, 8) : null);

// ---------------------------------------------------------------------------
// Three extended diagonal watermark lines (the primary visible mark)
// ---------------------------------------------------------------------------
export const WatermarkBackground = memo(function WatermarkBackground({ recipientEmail, documentId }) {
    const label = recipientEmail || 'SecureShare';
    const trk = shortTrk(documentId);
    const line = trk ? `${label}   ·   TRK-${trk}` : label;

    // Repeat the label text to span the full diagonal width
    const repeatedLine = `${line}     ${line}     ${line}     ${line}     ${line}`;

    // Three lines positioned at top-third, center, and bottom-third of the screen
    const linePositions = [
        SCREEN_HEIGHT * 0.2,
        SCREEN_HEIGHT * 0.5,
        SCREEN_HEIGHT * 0.8,
    ];

    return (
        <View style={styles.tileWrap} pointerEvents="none">
            {linePositions.map((topOffset, index) => (
                <View
                    key={index}
                    style={[
                        styles.diagonalLine,
                        {
                            top: topOffset,
                            left: -SCREEN_WIDTH * 0.3,
                            width: SCREEN_WIDTH * 2,
                        },
                    ]}
                >
                    <Text
                        numberOfLines={1}
                        style={styles.tileText}
                    >
                        {repeatedLine}
                    </Text>
                </View>
            ))}
        </View>
    );
});

// ---------------------------------------------------------------------------
// Single subtle drifting attribution line (liveness + timestamp)
// ---------------------------------------------------------------------------
const FloatingWatermark = memo(function FloatingWatermark({ recipientEmail, timestamp, documentId }) {
    const translateY = useRef(new Animated.Value(0)).current;

    const formatTime = () => {
        const d = new Date(timestamp || Date.now());
        return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    };

    const trk = shortTrk(documentId);

    useEffect(() => {
        // Gentle continuous vertical drift so a screenshot always differs slightly.
        const loop = Animated.loop(
            Animated.sequence([
                Animated.timing(translateY, { toValue: 1, duration: 6000, useNativeDriver: true }),
                Animated.timing(translateY, { toValue: 0, duration: 6000, useNativeDriver: true }),
            ])
        );
        loop.start();
        return () => loop.stop();
    }, [translateY]);

    const y = translateY.interpolate({
        inputRange: [0, 1],
        outputRange: [SCREEN_HEIGHT * 0.42, SCREEN_HEIGHT * 0.58],
    });

    return (
        <Animated.View style={[styles.floatWrap, { transform: [{ translateY: y }] }]} pointerEvents="none">
            <View style={styles.floatPill}>
                <Text style={styles.floatText} numberOfLines={1}>
                    {(recipientEmail || 'recipient@email.com')} · {formatTime()}{trk ? ` · TRK-${trk}` : ''}
                </Text>
            </View>
        </Animated.View>
    );
});

const styles = StyleSheet.create({
    tileWrap: {
        ...StyleSheet.absoluteFillObject,
        overflow: 'hidden',
        zIndex: 50,
    },
    diagonalLine: {
        position: 'absolute',
        transform: [{ rotate: '-30deg' }],
        justifyContent: 'center',
    },
    tileText: {
        color: 'rgba(150,150,150,0.22)',
        textShadowColor: 'rgba(0,0,0,0.25)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 1,
        fontSize: 13,
        fontWeight: '700',
        letterSpacing: 0.5,
        textAlign: 'center',
    },
    floatWrap: {
        position: 'absolute',
        left: 0,
        right: 0,
        alignItems: 'center',
        zIndex: 60,
    },
    floatPill: {
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 8,
        backgroundColor: 'rgba(15,20,30,0.68)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.15)',
        transform: [{ rotate: '-30deg' }],
    },
    floatText: {
        color: 'rgba(255,255,255,0.75)',
        fontSize: 12,
        fontWeight: '600',
        letterSpacing: 0.4,
    },
});

export default FloatingWatermark;
