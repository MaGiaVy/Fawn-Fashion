export const COD_GATEWAY_ADAPTER = Symbol('COD_GATEWAY_ADAPTER');
export const ZALOPAY_GATEWAY_ADAPTER = Symbol('ZALOPAY_GATEWAY_ADAPTER');

export interface CreatePaymentIntentInput {
  orderId: string;
  orderCode: string;
  userId: string;
  appTransId: string;
  amount: bigint;
  description: string;
  expireDurationSeconds: number;
  returnUrl?: string;
}

export interface CreatePaymentIntentResult {
  gateway: 'COD' | 'ZALOPAY';
  appTransId: string;
  zpTransToken: string | null;
  paymentUrl: string | null;
  qrCode: string | null;
  rawResponse: Record<string, unknown>;
}

export interface ParsedZaloPayCallback {
  appId: number;
  appTransId: string;
  appUser: string;
  amount: bigint;
  zpTransId: string;
  serverTime: Date;
  channel?: number;
}

export type GatewayQueryStatus = 'PAID' | 'PENDING' | 'FAILED';

export interface QueryPaymentStatusResult {
  status: GatewayQueryStatus;
  gatewayTransactionId: string | null;
  amount: bigint | null;
  returnCode: number;
  returnMessage: string;
  rawResponse: Record<string, unknown>;
}

export interface CreateRefundGatewayInput {
  mRefundId: string;
  zpTransId: string;
  amount: bigint;
  description: string;
}

export interface CreateRefundGatewayResult {
  status: 'SUCCEEDED' | 'REFUND_PENDING' | 'FAILED';
  gatewayRefundId: string | null;
  returnCode: number;
  returnMessage: string;
  rawResponse: Record<string, unknown>;
}

export interface PaymentGatewayAdapter {
  readonly gateway: 'COD' | 'ZALOPAY';
  createPaymentIntent(
    input: CreatePaymentIntentInput,
  ): Promise<CreatePaymentIntentResult>;
  verifyCallbackSignature(rawData: string, mac: string): boolean;
  parseCallbackPayload(rawData: string): ParsedZaloPayCallback;
  queryPaymentStatus(appTransId: string): Promise<QueryPaymentStatusResult>;
  createRefund(
    input: CreateRefundGatewayInput,
  ): Promise<CreateRefundGatewayResult>;
}
