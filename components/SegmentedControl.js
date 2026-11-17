/**
 * SegmentedControl.js
 *
 * A row of options where exactly one is picked.
 *   options: [{ value, label }]
 */

import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors } from '../theme';

const SegmentedControl = ({ options, value, onChange, disabled = false }) => (
  <View style={[styles.track, disabled && styles.disabled]} accessibilityRole="radiogroup">
    {options.map((option) => {
      const selected = option.value === value;
      return (
        <Pressable
          key={option.value}
          style={[styles.segment, selected && styles.segmentSelected]}
          onPress={() => {
            if (!selected) onChange(option.value);
          }}
          disabled={disabled}
          accessibilityRole="radio"
          accessibilityState={{ selected, disabled }}
          accessibilityLabel={option.label}
        >
          <Text style={[styles.label, selected && styles.labelSelected]}>{option.label}</Text>
        </Pressable>
      );
    })}
  </View>
);

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    backgroundColor: colors.background,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 3,
    gap: 3,
  },
  disabled: {
    opacity: 0.5,
  },
  segment: {
    flex: 1,
    minHeight: 38,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentSelected: {
    backgroundColor: colors.accent,
  },
  label: {
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: '600',
  },
  labelSelected: {
    color: '#00201a',
  },
});

export default SegmentedControl;
