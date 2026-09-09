import React from 'react';
import { View, StyleSheet, Text } from 'react-native';

interface StatusConfig {
  color: string;
  label: string;
}

const STATUS_MAP: Record<string, StatusConfig> = {
  accepted:    { color: '#F59E0B', label: 'Accepted' },
  active:      { color: '#16A34A', label: 'Active' },
  scheduled:   { color: '#2196F3', label: 'Scheduled' },
  completed:   { color: '#4CAF50', label: 'Completed' },
  cancelled:   { color: '#DC2626', label: 'Cancelled' },
  auto_cancelled: { color: '#DC2626', label: 'Cancelled' },
  'auto-cancelled': { color: '#DC2626', label: 'Cancelled' },
  available:   { color: '#16A34A', label: 'Available' },
  unavailable: { color: '#DC2626', label: 'Not Available' },
  not_marked:  { color: '#6B7280', label: 'Not Marked' },
  verified:    { color: '#16A34A', label: 'Verified' },
  submitted:   { color: '#F59E0B', label: 'Under Review' },
  pending:     { color: '#DC2626', label: 'Due' },
  boarded:     { color: '#2563EB', label: 'Boarded' },
  confirmed:   { color: '#2563EB', label: 'Confirmed' },
  not_completed: { color: '#DC2626', label: 'Cancelled' },
  'not-completed': { color: '#DC2626', label: 'Cancelled' },
};

interface StatusBadgeProps {
  status: string;
  size?: 'sm' | 'md';
}

const StatusBadge: React.FC<StatusBadgeProps> = ({ status, size = 'md' }) => {
  const safeStatus = (status || '').toLowerCase().trim();
  let config = STATUS_MAP[safeStatus];
  
  if (!config) {
    if (safeStatus.includes('cancel') || safeStatus.includes('not_complete')) {
      config = { color: '#DC2626', label: 'Cancelled' };
    } else {
      console.log("UNKNOWN STATUS RECEIVED:", status);
      config = { color: '#6B7280', label: 'Unknown' };
    }
  }

  const finalConfig = config;

  const paddingH = size === 'sm' ? 8 : 12;
  const paddingV = size === 'sm' ? 3 : 5;
  const fontSize = size === 'sm' ? 11 : 13;

  return (
    <View
      style={[
        styles.badge,
        {
          paddingHorizontal: paddingH,
          paddingVertical: paddingV,
          backgroundColor: finalConfig.color + '20',
        },
      ]}
    >
      <View style={[styles.dot, { backgroundColor: finalConfig.color }]} />
      <Text style={[styles.label, { fontSize, color: finalConfig.color }]}>
        {finalConfig.label}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 20,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 5,
  },
  label: {
    fontWeight: '600',
  },
});

export default StatusBadge;
