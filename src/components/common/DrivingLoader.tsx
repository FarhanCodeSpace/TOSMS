import React, { useEffect, useRef } from 'react';
import { View, StyleSheet, Animated, Easing, Dimensions } from 'react-native';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS } from '@constants/theme';

const { width } = Dimensions.get('window');

interface DrivingLoaderProps {
  message?: string;
}

const DrivingLoader: React.FC<DrivingLoaderProps> = ({ message = "Loading ride details..." }) => {
  // Bus moving from left to right
  const translateX = useRef(new Animated.Value(-100)).current;
  
  // Slight up and down bounce to simulate driving on a bumpy road
  const translateY = useRef(new Animated.Value(0)).current;

  // Cloud exhaust scaling
  const scale = useRef(new Animated.Value(0.5)).current;
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    // Bus drive animation
    Animated.loop(
      Animated.timing(translateX, {
        toValue: width + 100, // Drive off screen
        duration: 3000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    ).start();

    // Bouncing animation
    Animated.loop(
      Animated.sequence([
        Animated.timing(translateY, {
          toValue: -4,
          duration: 150,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: 0,
          duration: 150,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ])
    ).start();

    // Exhaust animation
    Animated.loop(
      Animated.parallel([
        Animated.timing(scale, {
          toValue: 1.5,
          duration: 400,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0,
          duration: 400,
          useNativeDriver: true,
        })
      ])
    ).start();
  }, [translateX, translateY, scale, opacity]);

  return (
    <View style={styles.container}>
      <View style={styles.animationArea}>
        {/* The Bus */}
        <Animated.View style={[styles.busContainer, { transform: [{ translateX }, { translateY }] }]}>
          <MaterialCommunityIcons name="bus-side" size={64} color={COLORS.primary} />
          
          {/* Exhaust particles */}
          <Animated.View style={[styles.exhaustContainer, { opacity, transform: [{ scale }] }]}>
            <MaterialCommunityIcons name="cloud" size={16} color="#9CA3AF" />
          </Animated.View>
        </Animated.View>
        
        {/* Road Base */}
        <View style={styles.roadLine} />
      </View>

      <Text style={styles.message}>{message}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
  },
  animationArea: {
    width: '100%',
    height: 120,
    justifyContent: 'flex-end',
    overflow: 'hidden',
    position: 'relative',
  },
  busContainer: {
    position: 'absolute',
    bottom: 12, // slightly above the road line
    left: 0,
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  exhaustContainer: {
    position: 'absolute',
    bottom: 8,
    left: -10,
  },
  roadLine: {
    position: 'absolute',
    bottom: 10,
    left: 0,
    right: 0,
    height: 6,
    backgroundColor: '#374151',
    borderRadius: 3,
    marginHorizontal: 20,
  },
  message: {
    marginTop: 24,
    fontSize: 16,
    fontWeight: '700',
    color: '#4B5563',
    letterSpacing: 0.5,
  },
});

export default DrivingLoader;
