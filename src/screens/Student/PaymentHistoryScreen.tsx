import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Modal,
} from 'react-native';
import { Text, Portal, Button } from 'react-native-paper';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { useAuth } from '@hooks/useAuth';
import { COLORS } from '@constants/theme';
import { db } from '@config/firebase';
import { COLLECTIONS } from '@config/firebaseCollections';
import { collection, query, where, onSnapshot, orderBy } from 'firebase/firestore';
import { getAuth } from "firebase/auth";
import { StackNavigationProp } from '@react-navigation/stack';
import { StudentHomeStackParamList } from '@navigation/types';
import LoadingSpinner from '@components/common/LoadingSpinner';
import EmptyState from '@components/common/EmptyState';
import StatusBadge from '@components/common/StatusBadge';
import { formatPKR, formatMonth, formatDate, formatPaymentMethod } from '@utils/formatters';

type PaymentHistoryScreenProps = {
  navigation: StackNavigationProp<StudentHomeStackParamList, 'PaymentHistory'>;
};

const PaymentHistoryScreen: React.FC<PaymentHistoryScreenProps> = ({ navigation }) => {
  const { currentUser } = useAuth();
  const [regularPayments, setRegularPayments] = useState<any[]>([]);
  const [exemptions, setExemptions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const previousExemptionsCountRef = useRef<number | null>(null);

  useEffect(() => {
    // If the component is loaded and we have fewer exemptions than before, it means an exemption was revoked
    if (previousExemptionsCountRef.current !== null && exemptions.length < previousExemptionsCountRef.current) {
      navigation.navigate('StudentHome' as never);
    }
    previousExemptionsCountRef.current = exemptions.length;
  }, [exemptions, navigation]);
  
  const [selectedPayment, setSelectedPayment] = useState<any>(null);
  const [modalVisible, setModalVisible] = useState(false);

  useEffect(() => {
    if (!currentUser?.uid) return;

    const paymentsQuery = query(
      collection(db, COLLECTIONS.FEE_PAYMENTS),
      where('studentId', '==', currentUser.uid),
      orderBy('submittedAt', 'desc')
    );

    const auth = getAuth();
    const unsubscribePayments = onSnapshot(paymentsQuery, (snapshot) => {
      if (!auth.currentUser) return;
      const p = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setRegularPayments(p);
      setLoading(false);
    }, (error: any) => {
      if (error.code === 'permission-denied') return;
      setLoading(false);
    });

    const exemptionsQuery = query(
      collection(db, COLLECTIONS.EXEMPTIONS),
      where('studentId', '==', currentUser.uid)
    );

    const unsubscribeExemptions = onSnapshot(exemptionsQuery, (snapshot) => {
      if (!auth.currentUser) return;
      const e = snapshot.docs.map(doc => {
        const data = doc.data();
        return {
          id: doc.id,
          ...data,
          feeExempt: true,
          paymentStatus: 'exempt',
          amount: data.amount || 5000,
          submittedAt: data.exemptedAt || data.createdAt,
        };
      });
      setExemptions(e);
    }, (error: any) => {
      if (error.code === 'permission-denied') return;
    });

    return () => {
      unsubscribePayments();
      unsubscribeExemptions();
    };
  }, [currentUser?.uid]);

  const exemptedMonths = new Set(exemptions.map(e => e.month).filter(Boolean));

  const filteredRegularPayments = regularPayments.filter(p => {
    if (exemptedMonths.has(p.month) && (p.paymentStatus === 'pending' || p.paymentStatus === 'due' || p.paymentStatus === 'unpaid' || p.paymentStatus === 'submitted')) {
      return false;
    }
    return true;
  });

  const payments = [...filteredRegularPayments, ...exemptions].sort((a, b) => {
    const timeA = a.submittedAt?.toMillis?.() || 0;
    const timeB = b.submittedAt?.toMillis?.() || 0;
    return timeB - timeA;
  });

  const verifiedPaymentsCount = payments.filter(p => p.paymentStatus === 'verified' && !p.feeExempt).length;
  const totalPaid = payments
    .filter(p => p.paymentStatus === 'verified' && !p.feeExempt)
    .reduce((sum, p) => sum + (p.amount || 0), 0);

  const openDetails = (payment: any) => {
    if (payment.paymentStatus === 'verified' || payment.feeExempt || payment.paymentStatus === 'exempt') {
      setSelectedPayment(payment);
      setModalVisible(true);
    }
  };

  const getStatusColor = (status: string) => {
    if (status === 'verified') return '#16A34A';
    if (status === 'submitted') return '#F59E0B';
    return '#DC2626';
  };

  const getStatusText = (status: string) => {
    if (status === 'verified') return 'Verified ✓';
    if (status === 'submitted') return 'Under Review';
    return 'Pending';
  };

  if (loading) {
    return <LoadingSpinner />;
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Icon name="arrow-left" size={24} color="#FFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Payment History</Text>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        
        {/* Stats Row */}
        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Icon name="check-circle" size={24} color="#16A34A" />
            <Text style={styles.statValue}>{verifiedPaymentsCount}</Text>
            <Text style={styles.statLabel}>Payments Made</Text>
          </View>
          <View style={styles.statCard}>
            <Icon name="cash-multiple" size={24} color={COLORS.primary} />
            <Text style={[styles.statValue, { color: COLORS.primary }]}>{formatPKR(totalPaid)}</Text>
            <Text style={styles.statLabel}>Total Paid</Text>
          </View>
        </View>

        {payments.length === 0 ? (
          <EmptyState
            iconName="receipt"
            title="No Payment History"
            subtitle="Your payment records will appear here."
          />
        ) : (
          payments.map(payment => {
            const isExempt = payment.feeExempt === true || payment.paymentStatus === 'exempt';
            const method = String(payment.paymentMethod || '');
            const isBank = method === 'bank_challan' || method === 'bank';
            const isPaddle = method === 'paddle';
            const iconName = isExempt ? 'check-decagram' : isBank ? 'bank' : isPaddle ? 'credit-card' : 'cellphone';
            const iconColor = isExempt ? '#6366F1' : isBank ? '#3B82F6' : isPaddle ? '#059669' : '#8B5CF6';
            const methodName = isExempt ? 'Exempted by Admin' : formatPaymentMethod(method);
            const monthDisplay = formatMonth(payment.month);

            return (
              <TouchableOpacity
                key={payment.id}
                style={styles.paymentCard}
                onPress={() => openDetails(payment)}
                activeOpacity={payment.paymentStatus === 'verified' || isExempt ? 0.7 : 1}
              >
                <View style={styles.paymentLeft}>
                  <View style={[styles.iconCircle, { backgroundColor: iconColor + '20' }]}>
                    <Icon name={iconName} size={24} color={iconColor} />
                  </View>
                  <View style={styles.paymentInfo}>
                    <Text style={styles.monthText}>{monthDisplay}</Text>
                    <Text style={styles.methodText}>{methodName}</Text>
                  </View>
                </View>
                <View style={styles.paymentRight}>
                  <Text style={styles.amountText}>{formatPKR(payment.amount)}</Text>
                  {isExempt ? (
                    <View style={[styles.statusBadge, { backgroundColor: '#EEF2FF' }]}>
                      <Text style={[styles.statusText, { color: '#6366F1' }]}>Exempt</Text>
                    </View>
                  ) : (
                    <StatusBadge status={payment.paymentStatus === 'verified' ? 'verified' : payment.paymentStatus === 'submitted' ? 'submitted' : 'pending'} size="sm" />
                  )}
                </View>
              </TouchableOpacity>
            );
          })
        )}
      </ScrollView>

      {/* Details Modal */}
      <Portal>
        <Modal
          visible={modalVisible}
          transparent={true}
          animationType="fade"
          onRequestClose={() => setModalVisible(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Payment Details</Text>
                <TouchableOpacity onPress={() => setModalVisible(false)}>
                  <Icon name="close" size={24} color={COLORS.textSecondary} />
                </TouchableOpacity>
              </View>
              
              {selectedPayment && (
                <View style={styles.modalBody}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Month</Text>
                    <Text style={styles.detailValue}>{formatMonth(selectedPayment.month)}</Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Method</Text>
                    <Text style={styles.detailValue}>
                      {selectedPayment.feeExempt || selectedPayment.paymentStatus === 'exempt' ? 'Exempted by Admin' : formatPaymentMethod(String(selectedPayment.paymentMethod || ''))}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Amount</Text>
                    <Text style={styles.detailValue}>{formatPKR(selectedPayment.amount)}</Text>
                  </View>
                  {!(selectedPayment.feeExempt || selectedPayment.paymentStatus === 'exempt') && (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>
                        {(() => {
                          const method = String(selectedPayment.paymentMethod || '');
                          if (method === 'bank_challan' || method === 'bank') return 'Challan No';
                          if (method === 'paddle') return 'Paddle Transaction';
                          return 'Transaction ID';
                        })()}
                      </Text>
                      <Text style={styles.detailValue}>
                        {selectedPayment.paymentMethod === 'bank_challan' || selectedPayment.paymentMethod === 'bank'
                          ? selectedPayment.challanNumber
                          : selectedPayment.paddleTransactionId || selectedPayment.transactionId}
                      </Text>
                    </View>
                  )}
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>{selectedPayment.feeExempt || selectedPayment.paymentStatus === 'exempt' ? 'Exempted On' : 'Verified On'}</Text>
                    <Text style={styles.detailValue}>
                      {selectedPayment.feeExempt || selectedPayment.paymentStatus === 'exempt'
                        ? (selectedPayment.exemptedAt ? formatDate(selectedPayment.exemptedAt) : (selectedPayment.submittedAt ? formatDate(selectedPayment.submittedAt) : '-'))
                        : (selectedPayment.verifiedAt ? formatDate(selectedPayment.verifiedAt) : 'Pending')}
                    </Text>
                  </View>
                  
                  <Button mode="contained" onPress={() => setModalVisible(false)} style={styles.modalBtn}>
                    Close
                  </Button>
                </View>
              )}
            </View>
          </View>
        </Modal>
      </Portal>

    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8F9FA' },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: { 
    backgroundColor: COLORS.primary, 
    flexDirection: 'row', 
    alignItems: 'center', 
    paddingTop: 50, 
    paddingBottom: 20,
    paddingHorizontal: 20 
  },
  backBtn: { marginRight: 16 },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#FFF' },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 40 },
  statsRow: { flexDirection: 'row', gap: 12, marginBottom: 16 },
  statCard: {
    flex: 1,
    backgroundColor: '#FFF',
    borderRadius: 12,
    padding: 16,
    elevation: 2,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
  },
  statValue: { fontSize: 20, fontWeight: '700', color: '#16A34A', marginTop: 8 },
  statLabel: { fontSize: 12, color: COLORS.textSecondary, marginTop: 4 },
  emptyState: { alignItems: 'center', justifyContent: 'center', marginTop: 60, gap: 10 },
  emptyTitle: { fontSize: 18, fontWeight: '600', color: COLORS.text },
  emptyText: { fontSize: 14, color: COLORS.textSecondary },
  paymentCard: {
    backgroundColor: '#FFF',
    borderRadius: 12,
    padding: 16,
    marginBottom: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    elevation: 1,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
  },
  paymentLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconCircle: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  paymentInfo: { justifyContent: 'center' },
  monthText: { fontSize: 15, fontWeight: '600', color: COLORS.text },
  methodText: { fontSize: 12, color: COLORS.textSecondary, marginTop: 2 },
  paymentRight: { alignItems: 'flex-end', justifyContent: 'center' },
  amountText: { fontSize: 14, fontWeight: '600', color: COLORS.primary, marginBottom: 6 },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  statusText: { fontSize: 11, fontWeight: '600' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modalContent: { width: '100%', backgroundColor: '#FFF', borderRadius: 16, overflow: 'hidden' },
  modalHeader: { padding: 20, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: 1, borderColor: '#E5E7EB' },
  modalTitle: { fontSize: 18, fontWeight: '700', color: COLORS.text },
  modalBody: { padding: 20 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 12, borderBottomWidth: 1, borderColor: '#F3F4F6' },
  detailLabel: { fontSize: 14, color: COLORS.textSecondary },
  detailValue: { fontSize: 14, fontWeight: '600', color: COLORS.text, textAlign: 'right', flex: 1, marginLeft: 20 },
  modalBtn: { marginTop: 24, borderRadius: 8, backgroundColor: COLORS.primary }
});

export default PaymentHistoryScreen;
