import { useState, type ReactNode } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';

import { useGalaxieNative } from './provider.js';

/**
 * Item que o controle remoto alcança: com `onPress`, vira um botão focável (borda de foco na TV); sem `onPress`, é só
 * uma View. `autoFocus` pede o foco inicial (`hasTVPreferredFocus`).
 */
export function Focusable({
  onPress,
  autoFocus = false,
  label,
  style,
  children,
  testID,
}: {
  onPress?: (() => void) | undefined;
  autoFocus?: boolean | undefined;
  label?: string | undefined;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
  testID?: string | undefined;
}) {
  const { theme } = useGalaxieNative();
  const [focused, setFocused] = useState(false);
  const id = testID ? { testID } : {};
  if (!onPress)
    return (
      <View style={style} {...id}>
        {children}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      {...(label ? { accessibilityLabel: label } : {})}
      focusable
      {...(autoFocus ? { hasTVPreferredFocus: true } : {})}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={[
        style,
        {
          borderRadius: theme.radius,
          borderWidth: theme.focusWidth,
          borderColor: focused ? theme.colors.focus : 'transparent',
        },
      ]}
      {...id}
    >
      {children}
    </Pressable>
  );
}
