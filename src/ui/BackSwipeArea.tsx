import { useLayoutEffect, useRef, type ComponentProps } from "react";
import {
  Animated,
  Modal,
  StyleSheet,
  View,
  useAnimatedValue,
  useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAppTheme } from "./AppTheme.tsx";
import { startBackSwipe } from "./backSwipe.ts";

export function SwipeModal({
  children,
  onRequestClose,
  ...props
}: ComponentProps<typeof Modal> & { onRequestClose: () => void }) {
  return (
    <Modal {...props} onRequestClose={onRequestClose}>
      <BackSwipeArea style={styles.fill} edges={[]} onBack={onRequestClose}>
        {children}
      </BackSwipeArea>
    </Modal>
  );
}

export function BackSwipeArea({
  onBack,
  children,
  ...props
}: ComponentProps<typeof SafeAreaView> & { onBack?: () => void }) {
  const { colors } = useAppTheme();
  const { width, height } = useWindowDimensions();
  const swipe = useRef<ReturnType<typeof startBackSwipe>>(null);
  const progress = useAnimatedValue(0);
  const top = useAnimatedValue(0);
  const enabled = Boolean(onBack);
  useLayoutEffect(() => {
    swipe.current = null;
    progress.setValue(0);
  }, [enabled, width, height, progress]);

  function reset() {
    if (!swipe.current) return;
    swipe.current = null;
    progress.setValue(0);
  }

  // A native Modal may already own the responder. Track raw touches
  // there too, and capture horizontal drags away from pressable rows.
  function move({ nativeEvent }: GestureResponderEvent) {
    if (!swipe.current) return;
    if (nativeEvent.touches.length !== 1) return reset();
    progress.setValue(swipe.current.move(nativeEvent));
  }

  return (
    <SafeAreaView
      {...props}
      onTouchStart={(touch) => {
        // Modal touches also travel through the underlying React tree. Arm
        // only the innermost screen, without stealing taps from its children.
        touch.stopPropagation();
        reset();
        const event = touch.nativeEvent;
        swipe.current =
          onBack && event.touches.length === 1
            ? startBackSwipe(event, width)
            : null;
        if (swipe.current)
          top.setValue(Math.max(0, Math.min(height - 40, event.pageY - 20)));
      }}
      onMoveShouldSetResponderCapture={({ nativeEvent }) =>
        nativeEvent.touches.length === 1 &&
        (swipe.current?.move(nativeEvent) ?? 0) > 0
      }
      onTouchMove={move}
      onTouchCancel={reset}
      onTouchEnd={({ nativeEvent }) => {
        if (!swipe.current) return;
        const back =
          !nativeEvent.touches.length && swipe.current.finish(nativeEvent);
        reset();
        if (back) onBack?.();
      }}
      onResponderReject={reset}
      onResponderTerminate={reset}
      onResponderTerminationRequest={() => !swipe.current}
    >
      {children}
      {enabled && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.indicator,
            {
              backgroundColor: colors.panel,
              borderColor: colors.line,
              opacity: progress,
              transform: [
                { translateY: top },
                {
                  translateX: progress.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-40, 12],
                  }),
                },
              ],
            },
          ]}
        >
          <View style={[styles.chevron, { borderColor: colors.ink }]} />
        </Animated.View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  indicator: {
    position: "absolute",
    top: 0,
    left: 0,
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  chevron: {
    width: 12,
    height: 12,
    marginLeft: 4,
    borderLeftWidth: 2.5,
    borderBottomWidth: 2.5,
    transform: [{ rotate: "45deg" }],
  },
});
