import { Injectable } from '@nestjs/common';
import type {
  CreatePaymentIntentInput,
  CreatePaymentIntentResult,
  CreateRefundGatewayInput,
  CreateRefundGatewayResult,
  ParsedZaloPayCallback,
  PaymentGatewayAdapter,
  QueryPaymentStatusResult,
} from '../payment-gateway-adapter.interface';
import {
  computeHmacSha256Hex,
  isProductionEnvironment,
  timingSafeHexEqual,
} from '../payments.types';

/**
 * Deterministic local/CI Mock ZaloPay Adapter.
 * Strictly forbidden in production (security_spec.md §8).
 */
@Injectable()
export class MockZaloPayAdapter implements PaymentGatewayAdapter {
  readonly gateway = 'ZALOPAY' as const;

  private readonly mockQueryResults = new Map<string, QueryPaymentStatusResult>();
  private readonly mockRefundResults = new Map<string, CreateRefundGatewayResult>();

  constructor(private readonly testKey2Override?: string) {
    if (isProductionEnvironment()) {
      throw new Error('MockZaloPayAdapter must NEVER be used in production.');
    }
  }

  private getKey2(): string {
    return (
      this.testKey2Override ??
      process.env.ZALOPAY_KEY2?.trim() ??
      'local-mock-zalopay-key2-non-prod'
    );
  }

  /** Helper for unit/integration tests to program active query outcomes. */
  setMockQueryResult(appTransId: string, result: QueryPaymentStatusResult): void {
    this.mockQueryResults.set(appTransId, result);
  }

  /** Helper for unit/integration tests to program refund outcomes. */
  setMockRefundResult(zpTransId: string, result: CreateRefundGatewayResult): void {
    this.mockRefundResults.set(zpTransId, result);
  }

  clearMockResults(): void {
    this.mockQueryResults.clear();
    this.mockRefundResults.clear();
  }

  /** Helper for tests to sign a valid callback payload using the active key2. */
  signCallbackForTest(rawData: string): string {
    return computeHmacSha256Hex(rawData, this.getKey2());
  }

  async createPaymentIntent(
    input: CreatePaymentIntentInput,
  ): Promise<CreatePaymentIntentResult> {
    const baseReturnUrl =
      input.returnUrl ??
      `${(process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '')}/checkout/result`;
    const paymentUrl = `${baseReturnUrl}?orderCode=${encodeURIComponent(input.orderCode)}&appTransId=${encodeURIComponent(input.appTransId)}&gateway=zalopay_mock`;
    const zpTransToken = `mock_zp_token_${input.appTransId}`;

    return {
      gateway: 'ZALOPAY',
      appTransId: input.appTransId,
      zpTransToken,
      paymentUrl,
      qrCode: `MOCK-ZALOPAY-QR:${input.appTransId}:${input.amount.toString()}`,
      rawResponse: {
        return_code: 1,
        return_message: 'mock_success',
        adapter: 'MockZaloPayAdapter',
      },
    };
  }

  verifyCallbackSignature(rawData: string, mac: string): boolean {
    if (!rawData || !mac) return false;
    const expected = computeHmacSha256Hex(rawData, this.getKey2());
    return timingSafeHexEqual(expected, mac);
  }

  parseCallbackPayload(rawData: string): ParsedZaloPayCallback {
    const parsed = JSON.parse(rawData) as {
      app_id?: number;
      app_trans_id?: string;
      app_user?: string;
      amount?: number | string;
      zp_trans_id?: number | string;
      server_time?: number;
      channel?: number;
    };

    if (
      !parsed.app_trans_id ||
      parsed.zp_trans_id === undefined ||
      parsed.zp_trans_id === null ||
      parsed.amount === undefined ||
      parsed.amount === null
    ) {
      throw new Error('Invalid ZaloPay callback data payload.');
    }

    return {
      appId: Number(parsed.app_id ?? 2554),
      appTransId: String(parsed.app_trans_id),
      appUser: String(parsed.app_user ?? ''),
      amount: BigInt(parsed.amount),
      zpTransId: String(parsed.zp_trans_id),
      serverTime: parsed.server_time ? new Date(parsed.server_time) : new Date(),
      channel: parsed.channel !== undefined ? Number(parsed.channel) : undefined,
    };
  }

  async queryPaymentStatus(appTransId: string): Promise<QueryPaymentStatusResult> {
    const configured = this.mockQueryResults.get(appTransId);
    if (configured) {
      return configured;
    }
    return {
      status: 'PENDING',
      gatewayTransactionId: null,
      amount: null,
      returnCode: 3,
      returnMessage: 'Order is processing (mock)',
      rawResponse: {
        return_code: 3,
        adapter: 'MockZaloPayAdapter',
      },
    };
  }

  async createRefund(
    input: CreateRefundGatewayInput,
  ): Promise<CreateRefundGatewayResult> {
    const configured = this.mockRefundResults.get(input.zpTransId);
    if (configured) {
      return configured;
    }
    return {
      status: 'SUCCEEDED',
      gatewayRefundId: `mock_refund_${input.mRefundId}`,
      returnCode: 1,
      returnMessage: 'Refund succeeded (mock)',
      rawResponse: {
        return_code: 1,
        adapter: 'MockZaloPayAdapter',
      },
    };
  }
}
