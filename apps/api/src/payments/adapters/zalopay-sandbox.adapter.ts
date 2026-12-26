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
  redactSensitivePayload,
  timingSafeHexEqual,
} from '../payments.types';

interface ZaloPayCreateApiResponse {
  return_code: number;
  return_message?: string;
  sub_return_code?: number;
  sub_return_message?: string;
  order_url?: string;
  zp_trans_token?: string;
  qr_code?: string;
}

interface ZaloPayQueryApiResponse {
  return_code: number;
  return_message?: string;
  is_processing?: boolean;
  amount?: number;
  zp_trans_id?: number | string;
}

interface ZaloPayRefundApiResponse {
  return_code: number;
  return_message?: string;
  refund_id?: number | string;
}

@Injectable()
export class ZaloPaySandboxAdapter implements PaymentGatewayAdapter {
  readonly gateway = 'ZALOPAY' as const;

  private readonly appId: number;
  private readonly key1: string;
  private readonly key2: string;
  private readonly endpoint: string;
  private readonly callbackUrl: string;
  private readonly defaultReturnUrl: string;

  constructor(config?: {
    appId?: number;
    key1?: string;
    key2?: string;
    endpoint?: string;
    callbackUrl?: string;
    defaultReturnUrl?: string;
  }) {
    const rawAppId = config?.appId ?? Number(process.env.ZALOPAY_APP_ID ?? '');
    const key1 = (config?.key1 ?? process.env.ZALOPAY_KEY1 ?? '').trim();
    const key2 = (config?.key2 ?? process.env.ZALOPAY_KEY2 ?? '').trim();

    if (!Number.isInteger(rawAppId) || rawAppId <= 0 || !key1 || !key2) {
      throw new Error(
        'ZaloPaySandboxAdapter requires valid ZALOPAY_APP_ID, ZALOPAY_KEY1, and ZALOPAY_KEY2.',
      );
    }

    this.appId = rawAppId;
    this.key1 = key1;
    this.key2 = key2;
    this.endpoint = (
      config?.endpoint ??
      process.env.ZALOPAY_ENDPOINT ??
      'https://sb-openapi.zalopay.vn/v2'
    ).replace(/\/+$/, '');
    this.callbackUrl = (
      config?.callbackUrl ??
      process.env.ZALOPAY_CALLBACK_URL ??
      'http://localhost:4000/api/v1/webhooks/zalopay'
    ).trim();
    this.defaultReturnUrl = (
      config?.defaultReturnUrl ??
      process.env.ZALOPAY_RETURN_URL ??
      `${(process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '')}/checkout/result`
    ).trim();
  }

  async createPaymentIntent(
    input: CreatePaymentIntentInput,
  ): Promise<CreatePaymentIntentResult> {
    const appTime = Date.now();
    const redirectUrl =
      input.returnUrl ??
      `${this.defaultReturnUrl}?orderCode=${encodeURIComponent(input.orderCode)}`;
    const embedData = JSON.stringify({
      redirecturl: redirectUrl,
      order_code: input.orderCode,
    });
    const item = JSON.stringify([
      {
        order_code: input.orderCode,
        amount: Number(input.amount),
      },
    ]);

    const amountNum = Number(input.amount);
    const macInput = [
      this.appId,
      input.appTransId,
      input.userId,
      amountNum,
      appTime,
      embedData,
      item,
    ].join('|');
    const mac = computeHmacSha256Hex(macInput, this.key1);

    const body = {
      app_id: this.appId,
      app_user: input.userId,
      app_time: appTime,
      amount: amountNum,
      app_trans_id: input.appTransId,
      embed_data: embedData,
      item,
      description: input.description,
      bank_code: '',
      callback_url: this.callbackUrl,
      expire_duration_seconds: Math.max(60, Math.min(900, input.expireDurationSeconds)),
      mac,
    };

    const response = await fetch(`${this.endpoint}/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });

    const parsed = (await response.json()) as ZaloPayCreateApiResponse;
    if (!response.ok || parsed.return_code !== 1 || !parsed.order_url) {
      throw new Error(
        `ZaloPay create failed (code=${parsed.return_code}): ${parsed.return_message ?? 'unknown error'}`,
      );
    }

    return {
      gateway: 'ZALOPAY',
      appTransId: input.appTransId,
      zpTransToken: parsed.zp_trans_token ?? null,
      paymentUrl: parsed.order_url,
      qrCode: parsed.qr_code ?? null,
      rawResponse: redactSensitivePayload(parsed) as Record<string, unknown>,
    };
  }

  verifyCallbackSignature(rawData: string, mac: string): boolean {
    if (!rawData || !mac) return false;
    const expected = computeHmacSha256Hex(rawData, this.key2);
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
      appId: Number(parsed.app_id ?? this.appId),
      appTransId: String(parsed.app_trans_id),
      appUser: String(parsed.app_user ?? ''),
      amount: BigInt(parsed.amount),
      zpTransId: String(parsed.zp_trans_id),
      serverTime: parsed.server_time ? new Date(parsed.server_time) : new Date(),
      channel: parsed.channel !== undefined ? Number(parsed.channel) : undefined,
    };
  }

  async queryPaymentStatus(appTransId: string): Promise<QueryPaymentStatusResult> {
    const macInput = `${this.appId}|${appTransId}|${this.key1}`;
    const mac = computeHmacSha256Hex(macInput, this.key1);

    const response = await fetch(`${this.endpoint}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_id: this.appId,
        app_trans_id: appTransId,
        mac,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const parsed = (await response.json()) as ZaloPayQueryApiResponse;
    const status =
      parsed.return_code === 1
        ? 'PAID'
        : parsed.return_code === 2
          ? 'FAILED'
          : 'PENDING';

    return {
      status,
      gatewayTransactionId:
        parsed.zp_trans_id !== undefined && parsed.zp_trans_id !== null
          ? String(parsed.zp_trans_id)
          : null,
      amount:
        parsed.amount !== undefined && parsed.amount !== null
          ? BigInt(parsed.amount)
          : null,
      returnCode: parsed.return_code,
      returnMessage: parsed.return_message ?? '',
      rawResponse: redactSensitivePayload(parsed) as Record<string, unknown>,
    };
  }

  async createRefund(
    input: CreateRefundGatewayInput,
  ): Promise<CreateRefundGatewayResult> {
    const timestamp = Date.now();
    const amountNum = Number(input.amount);
    const macInput = [
      this.appId,
      input.zpTransId,
      amountNum,
      input.description,
      timestamp,
    ].join('|');
    const mac = computeHmacSha256Hex(macInput, this.key1);

    const response = await fetch(`${this.endpoint}/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_id: this.appId,
        m_refund_id: input.mRefundId,
        zp_trans_id: Number(input.zpTransId) || input.zpTransId,
        amount: amountNum,
        timestamp,
        description: input.description,
        mac,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const parsed = (await response.json()) as ZaloPayRefundApiResponse;
    const status =
      parsed.return_code === 1
        ? 'SUCCEEDED'
        : parsed.return_code === 3
          ? 'REFUND_PENDING'
          : 'FAILED';

    return {
      status,
      gatewayRefundId:
        parsed.refund_id !== undefined && parsed.refund_id !== null
          ? String(parsed.refund_id)
          : input.mRefundId,
      returnCode: parsed.return_code,
      returnMessage: parsed.return_message ?? '',
      rawResponse: redactSensitivePayload(parsed) as Record<string, unknown>,
    };
  }
}
