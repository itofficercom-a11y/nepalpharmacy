import crypto from 'node:crypto';

export type PaymentProvider = 'esewa' | 'khalti' | 'fonepay';

export interface GatewayStatusInfo {
  provider: PaymentProvider;
  label: string;
  configured: boolean;
  requiredEnvVars: string[];
}

export function getGatewayStatuses(): GatewayStatusInfo[] {
  return [
    {
      provider: 'esewa',
      label: 'eSewa ePay v2',
      configured: Boolean(process.env['ESEWA_MERCHANT_CODE'] && process.env['ESEWA_SECRET_KEY']),
      requiredEnvVars: ['ESEWA_MERCHANT_CODE', 'ESEWA_SECRET_KEY'],
    },
    {
      provider: 'khalti',
      label: 'Khalti ePayment v2',
      configured: Boolean(process.env['KHALTI_SECRET_KEY']),
      requiredEnvVars: ['KHALTI_SECRET_KEY'],
    },
    {
      provider: 'fonepay',
      label: 'Fonepay via RuDwar',
      configured: Boolean(
        process.env['FONEPAY_MERCHANT_CODE'] &&
          process.env['FONEPAY_SECRET_KEY'] &&
          process.env['RUDWAR_API_KEY'],
      ),
      requiredEnvVars: ['FONEPAY_MERCHANT_CODE', 'FONEPAY_SECRET_KEY', 'RUDWAR_API_KEY'],
    },
  ];
}

export interface InitiateQrResult {
  transactionUuid: string;
  provider: PaymentProvider;
  amount: number;
  qrPayload: string;
  providerRefId: string;
  gatewayConfigured: boolean;
  status: 'pending' | 'failed';
  message: string;
  rawResponse: Record<string, unknown>;
}

export async function initiateProviderQr(params: {
  provider: PaymentProvider;
  amount: number;
  invoiceRef: string;
  pharmacyName: string;
}): Promise<InitiateQrResult> {
  const transactionUuid = `TXN-${params.provider.toUpperCase()}-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const amountStr = params.amount.toFixed(2);
  const appUrl = process.env['APP_URL'] || 'https://localhost:3000';

  if (params.provider === 'esewa') {
    const merchantCode = process.env['ESEWA_MERCHANT_CODE'];
    const secretKey = process.env['ESEWA_SECRET_KEY'];
    const baseUrl = process.env['ESEWA_API_BASE_URL'] || 'https://rc-epay.esewa.com.np';

    if (!merchantCode || !secretKey) {
      return {
        transactionUuid,
        provider: 'esewa',
        amount: params.amount,
        qrPayload: `esewa://pay?uuid=${transactionUuid}&amt=${amountStr}&ref=${encodeURIComponent(params.invoiceRef)}&status=UNCONFIGURED`,
        providerRefId: '',
        gatewayConfigured: false,
        status: 'pending',
        message:
          'eSewa merchant credentials (ESEWA_MERCHANT_CODE, ESEWA_SECRET_KEY) are not configured in server Secrets. Payment cannot be verified until official credentials are set.',
        rawResponse: { configured: false },
      };
    }

    const signedFields = 'total_amount,transaction_uuid,product_code';
    const messageStr = `total_amount=${amountStr},transaction_uuid=${transactionUuid},product_code=${merchantCode}`;
    const signature = crypto.createHmac('sha256', secretKey).update(messageStr).digest('base64');

    const payloadUrl = `${baseUrl}/api/epay/main/v2/form?amount=${amountStr}&total_amount=${amountStr}&transaction_uuid=${encodeURIComponent(transactionUuid)}&product_code=${encodeURIComponent(merchantCode)}&signed_field_names=${signedFields}&signature=${encodeURIComponent(signature)}`;

    return {
      transactionUuid,
      provider: 'esewa',
      amount: params.amount,
      qrPayload: payloadUrl,
      providerRefId: transactionUuid,
      gatewayConfigured: true,
      status: 'pending',
      message: 'Signed eSewa v2 payment request generated. Awaiting official eSewa verification.',
      rawResponse: { merchantCode, transactionUuid, signed: true },
    };
  }

  if (params.provider === 'khalti') {
    const secretKey = process.env['KHALTI_SECRET_KEY'];
    const baseUrl = process.env['KHALTI_API_BASE_URL'] || 'https://a.khalti.com/api/v2';

    if (!secretKey) {
      return {
        transactionUuid,
        provider: 'khalti',
        amount: params.amount,
        qrPayload: `khalti://pay?uuid=${transactionUuid}&amt=${amountStr}&ref=${encodeURIComponent(params.invoiceRef)}&status=UNCONFIGURED`,
        providerRefId: '',
        gatewayConfigured: false,
        status: 'pending',
        message:
          'Khalti secret key (KHALTI_SECRET_KEY) is not configured in server Secrets. Payment cannot be verified until official credentials are set.',
        rawResponse: { configured: false },
      };
    }

    const response = await fetch(`${baseUrl}/epayment/initiate/`, {
      method: 'POST',
      headers: {
        Authorization: `Key ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        return_url: `${appUrl}/payments/khalti/callback`,
        website_url: appUrl,
        amount: Math.round(params.amount * 100), // Paisa
        purchase_order_id: transactionUuid,
        purchase_order_name: `${params.pharmacyName} - ${params.invoiceRef}`,
      }),
    });

    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || typeof data['payment_url'] !== 'string') {
      return {
        transactionUuid,
        provider: 'khalti',
        amount: params.amount,
        qrPayload: '',
        providerRefId: '',
        gatewayConfigured: true,
        status: 'failed',
        message: String(data['detail'] || 'Khalti payment initiation rejected by provider.'),
        rawResponse: data,
      };
    }

    return {
      transactionUuid,
      provider: 'khalti',
      amount: params.amount,
      qrPayload: String(data['payment_url']),
      providerRefId: String(data['pidx'] || ''),
      gatewayConfigured: true,
      status: 'pending',
      message: 'Live Khalti ePayment QR generated. Scan to pay and verify via Khalti lookup API.',
      rawResponse: data,
    };
  }

  // Fonepay via RuDwar
  const merchantCode = process.env['FONEPAY_MERCHANT_CODE'];
  const secretKey = process.env['FONEPAY_SECRET_KEY'];
  const rudwarApiKey = process.env['RUDWAR_API_KEY'];
  const rudwarBase = process.env['RUDWAR_BASE_URL'] || 'https://api.rudwar.com/v1';

  if (!merchantCode || !secretKey || !rudwarApiKey) {
    return {
      transactionUuid,
      provider: 'fonepay',
      amount: params.amount,
      qrPayload: `fonepay://rudwar?uuid=${transactionUuid}&amt=${amountStr}&ref=${encodeURIComponent(params.invoiceRef)}&status=UNCONFIGURED`,
      providerRefId: '',
      gatewayConfigured: false,
      status: 'pending',
      message:
        'Fonepay/RuDwar credentials (FONEPAY_MERCHANT_CODE, FONEPAY_SECRET_KEY, RUDWAR_API_KEY) are not configured in server Secrets. Payment cannot be verified until official credentials are set.',
      rawResponse: { configured: false },
    };
  }

  const dataValidation = crypto
    .createHmac('sha512', secretKey)
    .update(`${amountStr},${transactionUuid},${merchantCode},${params.invoiceRef}`)
    .digest('hex');

  const response = await fetch(`${rudwarBase}/fonepay/qr/generate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${rudwarApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      merchantCode,
      prn: transactionUuid,
      amount: amountStr,
      remarks1: params.pharmacyName,
      remarks2: params.invoiceRef,
      dataValidation,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const qrMessage = typeof data['qrMessage'] === 'string' ? data['qrMessage'] : '';
  if (!response.ok || !qrMessage) {
    return {
      transactionUuid,
      provider: 'fonepay',
      amount: params.amount,
      qrPayload: '',
      providerRefId: '',
      gatewayConfigured: true,
      status: 'failed',
      message: String(data['message'] || 'Fonepay via RuDwar dynamic QR initiation failed.'),
      rawResponse: data,
    };
  }

  return {
    transactionUuid,
    provider: 'fonepay',
    amount: params.amount,
    qrPayload: qrMessage,
    providerRefId: String(data['thirdpartyQrWebSocketUrl'] || transactionUuid),
    gatewayConfigured: true,
    status: 'pending',
    message: 'Live Fonepay dynamic QR generated via RuDwar. Verify status after customer scans.',
    rawResponse: data,
  };
}

export interface VerifyProviderResult {
  verified: boolean;
  status: 'verified' | 'pending' | 'failed';
  providerRefId: string;
  message: string;
  rawResponse: Record<string, unknown>;
}

export async function verifyProviderTransaction(params: {
  provider: PaymentProvider;
  transactionUuid: string;
  providerRefId: string;
  amount: number;
}): Promise<VerifyProviderResult> {
  const amountStr = params.amount.toFixed(2);

  if (params.provider === 'esewa') {
    const merchantCode = process.env['ESEWA_MERCHANT_CODE'];
    const baseUrl = process.env['ESEWA_API_BASE_URL'] || 'https://rc-epay.esewa.com.np';
    if (!merchantCode || !process.env['ESEWA_SECRET_KEY']) {
      return {
        verified: false,
        status: 'pending',
        providerRefId: params.providerRefId,
        message:
          'Verification blocked: Configure ESEWA_MERCHANT_CODE and ESEWA_SECRET_KEY in server Secrets. Payments are never marked paid without official provider API confirmation.',
        rawResponse: { error: 'unconfigured' },
      };
    }

    const url = `${baseUrl}/api/epay/transaction/status/?product_code=${encodeURIComponent(merchantCode)}&total_amount=${encodeURIComponent(amountStr)}&transaction_uuid=${encodeURIComponent(params.transactionUuid)}`;
    const res = await fetch(url);
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const providerStatus = String(data['status'] || '').toUpperCase();
    const isComplete = res.ok && providerStatus === 'COMPLETE';
    return {
      verified: isComplete,
      status: isComplete ? 'verified' : providerStatus === 'CANCELED' || providerStatus === 'NOT_FOUND' ? 'failed' : 'pending',
      providerRefId: String(data['ref_id'] || params.providerRefId),
      message: isComplete
        ? `Verified by eSewa (Ref: ${String(data['ref_id'] || params.transactionUuid)})`
        : `eSewa returned status: ${providerStatus || 'PENDING'}`,
      rawResponse: data,
    };
  }

  if (params.provider === 'khalti') {
    const secretKey = process.env['KHALTI_SECRET_KEY'];
    const baseUrl = process.env['KHALTI_API_BASE_URL'] || 'https://a.khalti.com/api/v2';
    if (!secretKey) {
      return {
        verified: false,
        status: 'pending',
        providerRefId: params.providerRefId,
        message:
          'Verification blocked: Configure KHALTI_SECRET_KEY in server Secrets. Payments are never marked paid without official Khalti lookup confirmation.',
        rawResponse: { error: 'unconfigured' },
      };
    }

    const res = await fetch(`${baseUrl}/epayment/lookup/`, {
      method: 'POST',
      headers: {
        Authorization: `Key ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ pidx: params.providerRefId }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const providerStatus = String(data['status'] || '');
    const isComplete = res.ok && providerStatus === 'Completed';
    return {
      verified: isComplete,
      status: isComplete ? 'verified' : providerStatus === 'Expired' || providerStatus === 'User canceled' ? 'failed' : 'pending',
      providerRefId: String(data['transaction_id'] || params.providerRefId),
      message: isComplete
        ? `Verified by Khalti (Txn: ${String(data['transaction_id'] || params.providerRefId)})`
        : `Khalti lookup status: ${providerStatus || 'Pending'}`,
      rawResponse: data,
    };
  }

  // Fonepay via RuDwar
  const merchantCode = process.env['FONEPAY_MERCHANT_CODE'];
  const secretKey = process.env['FONEPAY_SECRET_KEY'];
  const rudwarApiKey = process.env['RUDWAR_API_KEY'];
  const rudwarBase = process.env['RUDWAR_BASE_URL'] || 'https://api.rudwar.com/v1';

  if (!merchantCode || !secretKey || !rudwarApiKey) {
    return {
      verified: false,
      status: 'pending',
      providerRefId: params.providerRefId,
      message:
        'Verification blocked: Configure FONEPAY_MERCHANT_CODE, FONEPAY_SECRET_KEY, and RUDWAR_API_KEY in server Secrets. Payments are never marked paid from screenshots.',
      rawResponse: { error: 'unconfigured' },
    };
  }

  const res = await fetch(`${rudwarBase}/fonepay/qr/status`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${rudwarApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      merchantCode,
      prn: params.transactionUuid,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const providerStatus = String(data['paymentStatus'] || data['status'] || '').toUpperCase();
  const isComplete = res.ok && (providerStatus === 'SUCCESS' || providerStatus === 'COMPLETE');
  return {
    verified: isComplete,
    status: isComplete ? 'verified' : providerStatus === 'FAILED' ? 'failed' : 'pending',
    providerRefId: String(data['traceId'] || params.providerRefId),
    message: isComplete
      ? `Verified by Fonepay/RuDwar (Trace: ${String(data['traceId'] || params.transactionUuid)})`
      : `Fonepay/RuDwar status: ${providerStatus || 'PENDING'}`,
    rawResponse: data,
  };
}
