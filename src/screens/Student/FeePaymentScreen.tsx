import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import { Text, Button } from 'react-native-paper';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { useAuth } from '@hooks/useAuth';
import { COLORS } from '@constants/theme';
import { db } from '@config/firebase';
import { COLLECTIONS } from '@config/firebaseCollections';
import { COMPANY_INFO } from '@constants/companyInfo';
import { collection, query, where, doc, setDoc, Timestamp, getDoc, getDocs, onSnapshot, limit } from 'firebase/firestore';
import { getAuth } from "firebase/auth";
import { format } from 'date-fns';
import { StackNavigationProp } from '@react-navigation/stack';
import { StudentHomeStackParamList } from '@navigation/types';
import LoadingSpinner from '@components/common/LoadingSpinner';
import { formatPKR } from '@utils/formatters';
import { formatUsdFromPkr } from '@utils/currency';

WebBrowser.maybeCompleteAuthSession();

type FeePaymentScreenProps = {
  navigation: StackNavigationProp<StudentHomeStackParamList, 'FeePayment'>;
};

type PaymentMethodOption = 'bank' | 'paddle';

const FeePaymentScreen: React.FC<FeePaymentScreenProps> = ({ navigation }) => {
  const { currentUser } = useAuth();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feeAmount, setFeeAmount] = useState<number>(0);
  const [routeName, setRouteName] = useState<string>('');
  const [paymentStatus, setPaymentStatus] = useState<any>(null);
  const [isExempt, setIsExempt] = useState(false);
  const [feeDocExempt, setFeeDocExempt] = useState(false);
  const [collDocExempt, setCollDocExempt] = useState(false);
  const wasExemptRef = useRef(false);

  useEffect(() => {
    const newIsExempt = feeDocExempt || collDocExempt;
    
    if (wasExemptRef.current && !newIsExempt) {
      // Exemption was revoked while on this screen
      navigation.navigate('StudentHome' as never);
    }
    
    setIsExempt(newIsExempt);
    
    if (newIsExempt) {
      wasExemptRef.current = true;
    }
  }, [feeDocExempt, collDocExempt, navigation]);
  
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethodOption | null>(null);

  const currentMonth = format(new Date(), 'yyyy-MM');
  const currentMonthDisplay = format(new Date(), 'MMMM yyyy');
  const paymentApiUrl = process.env.EXPO_PUBLIC_PAYMENT_API_URL || 'http://localhost:3000';

  // Once the server marks this month paid, close the checkout browser so the
  // student lands back in the app. iOS supports this; on Android it throws
  // and the checkout page's "Return to TOSMS app" button does the job.
  useEffect(() => {
    if (submitting && paymentStatus?.paymentStatus === 'verified') {
      WebBrowser.dismissBrowser()?.catch(() => {});
    }
  }, [submitting, paymentStatus?.paymentStatus]);

  useEffect(() => {
    const cleanup = fetchData();
    return () => {
      cleanup.then(unsub => unsub?.());
    };
  }, []);

  const fetchData = async () => {
    if (!currentUser?.uid) return;
    try {
      const feeQuery = query(
        collection(db, COLLECTIONS.FEE_PAYMENTS),
        where('studentId', '==', currentUser.uid),
        where('month', '==', currentMonth)
      );

      const auth = getAuth();
      const unsubscribeFee = onSnapshot(feeQuery, (snapshot) => {
        if (!auth.currentUser) return;
        if (!snapshot.empty) {
          const docs = snapshot.docs.map(d => ({ id: d.id, ...d.data() as any }));
          const exemptDoc = docs.find(d => d.feeExempt === true || d.paymentStatus === 'exempt');
          const data = exemptDoc || docs[0];
          setPaymentStatus(data);
          setFeeDocExempt(data.feeExempt === true || data.paymentStatus === 'exempt');
        } else {
          setPaymentStatus(null);
          setFeeDocExempt(false);
        }
      }, (error: { code?: string }) => {
        if (error.code === 'permission-denied') return;
      });

      const exemptionsQuery = query(
        collection(db, COLLECTIONS.EXEMPTIONS),
        where('studentId', '==', currentUser.uid)
      );

      const unsubscribeExemption = onSnapshot(exemptionsQuery, (snapshot) => {
        if (!auth.currentUser) return;
        const docs = snapshot.docs.map(d => d.data());
        const isExemptMatch = docs.some(docData => {
          const isUserMatch = docData.studentId === currentUser.uid || docData.userId === currentUser.uid;
          const isMonthMatch = docData.month === currentMonth || !docData.month;
          return isUserMatch && isMonthMatch;
        });
        setCollDocExempt(isExemptMatch);
      }, (error: { code?: string }) => {
        if (error.code === 'permission-denied') return;
      });



      const routeQuery = query(
        collection(db, COLLECTIONS.ROUTES),
        where('studentIds', 'array-contains', currentUser.uid),
        limit(1)
      );
      const routeSnap = await getDocs(routeQuery);
      
      if (!routeSnap.empty) {
        const routeDoc = routeSnap.docs[0];
        setRouteName(routeDoc.data().routeName || '');
      }

      const companyInfoDoc = await getDoc(doc(db, "settings", "companyInfo"));
      if (companyInfoDoc.exists()) {
        setFeeAmount(companyInfoDoc.data().monthlyFee || 0);
      }

      return () => {
        unsubscribeFee();
        unsubscribeExemption();
      };
    } catch {
      Alert.alert('Error', 'Failed to load fee information.');
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateChallan = async () => {
    if (!currentUser?.uid) return;
    setSubmitting(true);
    try {
      const yearMonth = format(new Date(), 'yyyyMM');
      const shortUid = currentUser.uid.substring(0, 6).toUpperCase();
      const challanNumber = `TOSMS-${yearMonth}-${shortUid}`;
      
      const newChallanRef = doc(collection(db, COLLECTIONS.CHALLANS));
      
      const challanData = {
        challanId: newChallanRef.id,
        studentId: currentUser.uid,
        studentName: currentUser.fullName,
        studentPhone: currentUser.phone || '',
        routeId: currentUser.routeId || '',
        routeName: routeName,
        month: currentMonth,
        amount: feeAmount,
        challanNumber: challanNumber,
        status: 'generated',
        generatedAt: Timestamp.now(),
      };

      await setDoc(newChallanRef, challanData);
      setSubmitting(false);
      
      navigation.navigate('ChallanView', { challanId: newChallanRef.id });
    } catch {
      Alert.alert('Error', 'Failed to generate challan slip.');
      setSubmitting(false);
    }
  };

  const handlePaddlePayment = async () => {
    if (!currentUser?.uid) return;
    if (!feeAmount) {
      Alert.alert('Error', 'No fee amount found for your route.');
      return;
    }

    setSubmitting(true);
    try {
      const auth = getAuth();
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        Alert.alert('Error', 'Please sign in again to pay by card.');
        return;
      }

      const returnUrl = Linking.createURL('payment-return');
      const createRes = await fetch(`${paymentApiUrl}/api/paddle/create-transaction`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          returnUrl,
          // Fulfillment is server-side (auto-poll). apiBase kept for older hosts only.
          apiBase: paymentApiUrl.replace(/\/$/, ''),
        }),
      });

      const createData: unknown = await createRes.json().catch(() => ({}));
      if (!createRes.ok) {
        const message =
          typeof createData === 'object' &&
          createData !== null &&
          'error' in createData &&
          typeof createData.error === 'string'
            ? createData.error
            : 'Failed to start card payment.';
        throw new Error(message);
      }

      if (
        typeof createData !== 'object' ||
        createData === null ||
        !('checkoutUrl' in createData) ||
        typeof createData.checkoutUrl !== 'string'
      ) {
        throw new Error('Payment server returned an invalid response.');
      }

      const createdTxnId =
        'transactionId' in createData &&
        typeof createData.transactionId === 'string' &&
        createData.transactionId.startsWith('txn_')
          ? createData.transactionId
          : '';

      if (!createdTxnId) {
        throw new Error('Payment server did not return a transaction id.');
      }

      await WebBrowser.openAuthSessionAsync(createData.checkoutUrl, returnUrl);

      // Server auto-poller also fulfills; this just waits until Firestore is ready.
      let saved = false;
      let lastError = 'Payment is still confirming…';
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const fulfillRes = await fetch(`${paymentApiUrl}/api/paddle/fulfill`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transactionId: createdTxnId }),
        });
        const fulfillData: unknown = await fulfillRes.json().catch(() => ({}));
        if (fulfillRes.ok) {
          saved = true;
          break;
        }
        if (
          typeof fulfillData === 'object' &&
          fulfillData !== null &&
          'error' in fulfillData &&
          typeof fulfillData.error === 'string'
        ) {
          lastError = fulfillData.error;
        }
        // 409 = not completed in Paddle yet — keep waiting
        await new Promise((r) => setTimeout(r, 2000));
      }

      if (!saved) {
        throw new Error(
          `${lastError} Open Fee Payment again in a few seconds — the server is still confirming.`,
        );
      }

      Alert.alert('Fee Paid!', 'Your card payment was verified.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Card payment failed.';
      Alert.alert('Error', message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <LoadingSpinner />;
  }

  if (isExempt || paymentStatus?.paymentStatus === 'exempt') {
    return (
      <View style={styles.stateContainer}>
        <Icon name="check-circle" size={64} color="#6366F1" />
        <Text style={styles.stateTitle}>Fee Exempted!</Text>
        <Text style={styles.stateText}>Your fee for {currentMonthDisplay} has been exempted by the Admin.</Text>
        <Button 
          mode="outlined" 
          style={{ marginTop: 24, borderRadius: 8, borderColor: COLORS.primary }}
          textColor={COLORS.primary}
          onPress={() => navigation.navigate('PaymentHistory')}
        >
          View Payment History
        </Button>
      </View>
    );
  }

  if (paymentStatus?.paymentStatus === 'verified') {
    return (
      <View style={styles.stateContainer}>
        <Icon name="check-circle" size={64} color="#16A34A" />
        <Text style={styles.stateTitle}>Fee Paid!</Text>
        <Text style={styles.stateText}>Your fee for {currentMonthDisplay} is verified.</Text>
        <Button 
          mode="outlined" 
          style={{ marginTop: 24, borderRadius: 8, borderColor: COLORS.primary }}
          textColor={COLORS.primary}
          onPress={() => navigation.navigate('PaymentHistory')}
        >
          View Payment History
        </Button>
      </View>
    );
  }

  if (paymentStatus?.paymentStatus === 'submitted') {
    return (
      <View style={styles.stateContainer}>
        <Icon name="clock-outline" size={64} color="#F59E0B" />
        <Text style={styles.stateTitle}>Payment Under Review</Text>
        <Text style={styles.stateText}>We will notify you once verified.</Text>
        <Button 
          mode="outlined" 
          style={{ marginTop: 24, borderRadius: 8, borderColor: COLORS.primary }}
          textColor={COLORS.primary}
          onPress={() => navigation.navigate('PaymentHistory')}
        >
          View Payment History
        </Button>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Icon name="arrow-left" size={24} color="#FFF" />
        </TouchableOpacity>
        <View style={styles.headerTextContainer}>
          <Text style={styles.headerTitle}>Monthly Transport Fee</Text>
          <Text style={styles.headerSubtitle}>{currentMonthDisplay}</Text>
        </View>
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.scroll}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
        <View style={styles.summaryCard}>
          <View style={styles.summaryRow}>
            <Icon name="account" size={20} color={COLORS.textSecondary} />
            <Text style={styles.summaryText}>{currentUser?.fullName}</Text>
          </View>
          <View style={styles.summaryRow}>
            <Icon name="map-marker-path" size={20} color={COLORS.textSecondary} />
            <Text style={styles.summaryText}>{routeName || 'No route assigned'}</Text>
          </View>
          <View style={styles.summaryRow}>
            <Icon name="cash" size={20} color={COLORS.primary} />
            <Text style={[styles.summaryText, { color: COLORS.primary, fontWeight: '700' }]}>{formatPKR(feeAmount)}</Text>
          </View>
          <View style={styles.summaryRow}>
            <Icon name="credit-card-outline" size={20} color={COLORS.textSecondary} />
            <Text style={styles.summaryText}>Card charge ≈ {formatUsdFromPkr(feeAmount)}</Text>
          </View>
          <View style={styles.summaryRow}>
            <Icon name="calendar-alert" size={20} color="#DC2626" />
            <Text style={[styles.summaryText, { color: '#DC2626' }]}>Due: {COMPANY_INFO.FEE_DUE_DATE}</Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>Select Payment Method</Text>

        {[
          { id: 'paddle' as const, icon: 'credit-card', title: 'Debit / Credit Card', desc: `Pay ${formatUsdFromPkr(feeAmount)} securely via Paddle` },
          { id: 'bank' as const, icon: 'bank', title: 'Bank Deposit', desc: 'Generate a challan slip' },
        ].map(method => (
          <TouchableOpacity 
            key={method.id}
            style={[
              styles.methodCard, 
              selectedMethod === method.id && styles.methodCardSelected
            ]}
            onPress={() => setSelectedMethod(method.id)}
          >
            <Icon name={method.icon} size={28} color={selectedMethod === method.id ? COLORS.primary : COLORS.textSecondary} />
            <View style={styles.methodTextContainer}>
              <Text style={styles.methodTitle}>{method.title}</Text>
              <Text style={styles.methodDesc}>{method.desc}</Text>
            </View>
          </TouchableOpacity>
        ))}

        {selectedMethod === 'paddle' && (
          <View style={styles.actionSection}>
            <Text style={styles.methodDesc}>
              Opens a secure Paddle checkout. Amount is charged in USD at 280 PKR = $1.
            </Text>
            <TouchableOpacity 
              style={[styles.primaryBtn, { marginTop: 12 }]} 
              onPress={handlePaddlePayment}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.primaryBtnText}>Pay {formatUsdFromPkr(feeAmount)} by Card</Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        {selectedMethod === 'bank' && (
          <View style={styles.actionSection}>
            <TouchableOpacity 
              style={styles.primaryBtn} 
              onPress={handleGenerateChallan}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.primaryBtnText}>Generate Challan</Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8F9FA' },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  stateContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#FFF', padding: 24 },
  stateTitle: { fontSize: 24, fontWeight: '700', marginTop: 16, color: COLORS.text },
  stateText: { fontSize: 15, color: COLORS.textSecondary, marginTop: 8, textAlign: 'center' },
  header: { 
    backgroundColor: COLORS.primary, 
    flexDirection: 'row', 
    alignItems: 'center', 
    paddingTop: 50, 
    paddingBottom: 20,
    paddingHorizontal: 20 
  },
  backBtn: { marginRight: 16 },
  headerTextContainer: { flex: 1 },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#FFF' },
  headerSubtitle: { fontSize: 14, color: '#FFF', opacity: 0.8 },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 10 },
  summaryCard: { 
    backgroundColor: '#FFF', 
    borderRadius: 12, 
    padding: 16, 
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
    marginBottom: 20 
  },
  summaryRow: { flexDirection: 'row', alignItems: 'center', marginVertical: 6, gap: 10 },
  summaryText: { fontSize: 15, color: COLORS.text },
  sectionTitle: { fontSize: 16, fontWeight: '600', color: COLORS.text, marginBottom: 12 },
  methodCard: { 
    backgroundColor: '#FFF', 
    borderRadius: 12, 
    padding: 16, 
    marginBottom: 10, 
    flexDirection: 'row', 
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#E5E7EB'
  },
  methodCardSelected: {
    borderColor: COLORS.primary,
    backgroundColor: '#F0F4FF'
  },
  methodTextContainer: { marginLeft: 16, flex: 1 },
  methodTitle: { fontSize: 15, fontWeight: '600', color: COLORS.text },
  methodDesc: { fontSize: 12, color: COLORS.textSecondary, marginTop: 4 },
  actionSection: { marginTop: 10 },
  primaryBtn: { 
    backgroundColor: COLORS.primary, 
    borderRadius: 10, 
    padding: 14, 
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%' 
  },
  primaryBtnText: { color: '#FFF', fontSize: 16, fontWeight: '600' },
  instructionsCard: {
    backgroundColor: '#FFF',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB'
  },
  instructionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  instructionTitle: { fontSize: 15, fontWeight: '600', color: COLORS.text },
  accountBox: { 
    backgroundColor: '#F3F4F6', 
    borderRadius: 8, 
    padding: 12, 
    flexDirection: 'row', 
    justifyContent: 'space-between', 
    alignItems: 'center',
    marginBottom: 12
  },
  accountNumber: { fontSize: 18, fontWeight: '700', color: COLORS.primary, letterSpacing: 1 },
  amountToSend: { fontSize: 15, fontWeight: '700', color: COLORS.text, marginBottom: 16 },
  input: { backgroundColor: '#FFF', marginBottom: 12 }
});

export default FeePaymentScreen;
