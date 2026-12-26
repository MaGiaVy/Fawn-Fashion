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

@Injectable()
export class CodPaymentAdapter implements PaymentGatewayAdapter {
  readonly gateway = 'COD' as const;

  async createPaymentIntent(
    input: CreatePaymentIntentInput,
  ): Promise<CreatePaymentIntentResult> {
    return {
      gateway: 'COD',
      appTransId: input.appTransId,
      zpTransToken: null,
      paymentUrl: null,
      qrCode: null,
      rawResponse: {
        mode: 'COD',
        status: 'UNPAID',
        order_code: input.orderCode,
      },
    };
  }

  verifyCallbackSignature(): boolean {
    return false;
  }

  parseCallbackPayload(): ParsedZaloPayCallback {
    throw new Error('COD adapter does not support online gateway callbacks.');
  }

  async queryPaymentStatus(): Promise<QueryPaymentStatusResult> {
    return {
      status: 'PENDING',
      gatewayTransactionId: null,
      amount: null,
      returnCode: 3,
      returnMessage: 'COD payment is confirmed on delivery or by admin.',
      rawResponse: { mode: 'COD' },
    };
  }

  async createRefund(
    input: CreateRefundGatewayInput,
  ): Promise<CreateRefundGatewayResult> {
    return {
      status: 'FAILED',
      gatewayRefundId: null,
      returnCode: -1,
      returnMessage: `COD refund (${input.mRefundId}) must use MANUAL_BANK_TRANSFER channel.`,
      rawResponse: { mode: 'COD' },
    };
  }
}
