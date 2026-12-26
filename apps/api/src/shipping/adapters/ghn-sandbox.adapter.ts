import { timingSafeEqual } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { BusinessException } from '../../common/api-response';
import type {
  CarrierCalculateFeeInput,
  CarrierCalculateFeeResult,
  CarrierCreateShipmentInput,
  CarrierCreateShipmentResult,
  CarrierShipmentDetail,
  ParsedGhnWebhook,
  ShippingCarrierAdapter,
  WebhookVerificationResult,
} from '../shipping-carrier-adapter.interface';
import {
  GHN_API_TIMEOUT_MS,
  GHN_FEE_TIMEOUT_MS,
  type ShipmentLabelFormat,
} from '../shipping.types';

interface GhnEnvelope<T> {
  code?: number;
  message?: string;
  code_message?: string;
  data?: T | null;
}

function safeEqual(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  if (!key) return '';
  const raw = headers[key];
  if (Array.isArray(raw)) return (raw[0] ?? '').trim();
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * Real GHN Sandbox / Production Adapter (FR-08-01).
 * Never hardcodes GHN_TOKEN or GHN_SHOP_ID — reads exclusively from environment variables.
 */
@Injectable()
export class GhnSandboxAdapter implements ShippingCarrierAdapter {
  readonly carrierCode = 'GHN';
  readonly isMock = false;

  private getConfig(): {
    endpoint: string;
    token: string;
    shopId: string;
    webhookToken: string;
  } {
    const endpoint = (
      process.env.GHN_ENDPOINT ??
      'https://dev-online-gateway.ghn.vn/shiip/public-api'
    ).replace(/\/+$/, '');
    const token = process.env.GHN_TOKEN?.trim() ?? '';
    const shopId = process.env.GHN_SHOP_ID?.trim() ?? '';
    const webhookToken = process.env.GHN_WEBHOOK_TOKEN?.trim() ?? '';

    if (!token || !shopId) {
      throw new BusinessException(
        'INTERNAL_SERVER_ERROR',
        'Thiếu cấu hình GHN_TOKEN hoặc GHN_SHOP_ID cho GHN Sandbox.',
        HttpStatus.BAD_GATEWAY,
      );
    }

    return { endpoint, token, shopId, webhookToken };
  }

  private async requestGhn<T>(
    path: string,
    body: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<GhnEnvelope<T>> {
    const { endpoint, token, shopId } = this.getConfig();
    const res = await fetch(`${endpoint}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Token: token,
        ShopId: shopId,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const json = (await res.json().catch(() => ({}))) as GhnEnvelope<T>;
    if (!res.ok || (json.code !== undefined && json.code !== 200)) {
      throw new Error(
        `GHN ${path} failed (${res.status}): ${json.message ?? json.code_message ?? 'unknown error'}`,
      );
    }
    return json;
  }

  async calculateFee(
    input: CarrierCalculateFeeInput,
  ): Promise<CarrierCalculateFeeResult> {
    const payload: Record<string, unknown> = {
      service_type_id: 2, // Hàng nhẹ / Tiêu chuẩn
      insurance_value: Math.min(5_000_000, Math.max(0, Math.round(input.insuranceValue))),
      from_ward_code: input.fromWardCode,
      to_ward_code: input.toWardCode,
      weight: Math.max(50, Math.round(input.weightGrams)),
      length: input.lengthCm ?? 25,
      width: input.widthCm ?? 20,
      height: input.heightCm ?? 10,
      ...(input.fromDistrictId ? { from_district_id: input.fromDistrictId } : {}),
      ...(input.toDistrictId ? { to_district_id: input.toDistrictId } : {}),
    };

    const res = await this.requestGhn<{
      total?: number;
      service_fee?: number;
      leadtime?: number;
    }>('/v2/shipping-order/fee', payload, GHN_FEE_TIMEOUT_MS);

    const total = Number(res.data?.total ?? res.data?.service_fee ?? 0);
    if (!Number.isFinite(total) || total <= 0) {
      throw new Error('GHN calculateFee returned invalid total fee.');
    }

    const expectedDeliveryDate = res.data?.leadtime
      ? new Date(Number(res.data.leadtime) * 1000)
      : new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

    return {
      shippingFee: BigInt(Math.round(total)),
      serviceName: 'Hàng nhẹ (Tiêu chuẩn GHN)',
      expectedDeliveryDate,
      feeSource: 'GHN_LIVE',
      rawResponse: res.data,
    };
  }

  async createShipment(
    input: CarrierCreateShipmentInput,
  ): Promise<CarrierCreateShipmentResult> {
    const payload: Record<string, unknown> = {
      payment_type_id: input.codAmount > 0n ? 2 : 1,
      note: input.note ?? '',
      required_note: input.requiredNote,
      client_order_code: input.clientOrderCode,
      from_name: input.fromName,
      from_phone: input.fromPhone,
      from_address: input.fromAddress,
      from_ward_code: input.fromWardCode,
      ...(input.fromDistrictId ? { from_district_id: input.fromDistrictId } : {}),
      to_name: input.toName,
      to_phone: input.toPhone,
      to_address: input.toAddress,
      to_ward_code: input.toWardCode,
      ...(input.toDistrictId ? { to_district_id: input.toDistrictId } : {}),
      cod_amount: Number(input.codAmount),
      insurance_value: Math.min(5_000_000, Number(input.insuranceValue)),
      weight: input.weightGrams,
      length: input.lengthCm,
      width: input.widthCm,
      height: input.heightCm,
      service_type_id: 2,
      items: input.items.map((item) => ({
        name: item.name,
        code: item.code,
        quantity: item.quantity,
        price: item.price,
        weight: item.weightGrams,
      })),
    };

    const res = await this.requestGhn<{
      order_code?: string;
      total_fee?: number | string;
      expected_delivery_time?: string;
    }>('/v2/shipping-order/create', payload, GHN_API_TIMEOUT_MS);

    const trackingCode = res.data?.order_code?.trim();
    if (!trackingCode) {
      throw new Error('GHN createShipment did not return an order_code.');
    }

    const feeRaw = Number(res.data?.total_fee ?? 0);
    const expectedDeliveryAt = res.data?.expected_delivery_time
      ? new Date(res.data.expected_delivery_time)
      : null;

    return {
      trackingCode,
      actualCarrierFee:
        Number.isFinite(feeRaw) && feeRaw >= 0 ? BigInt(Math.round(feeRaw)) : 0n,
      expectedDeliveryAt:
        expectedDeliveryAt && !Number.isNaN(expectedDeliveryAt.getTime())
          ? expectedDeliveryAt
          : null,
      rawResponse: res.data,
    };
  }

  async cancelShipment(
    trackingCode: string,
  ): Promise<{ cancelled: boolean; alreadyPickedUp?: boolean; rawResponse?: unknown }> {
    try {
      const res = await this.requestGhn<
        Array<{ order_code?: string; result?: boolean; message?: string }>
      >('/v2/switch-status/cancel', { order_codes: [trackingCode] }, GHN_API_TIMEOUT_MS);

      const first = Array.isArray(res.data) ? res.data[0] : null;
      if (first && first.result === false) {
        const msg = (first.message ?? '').toLowerCase();
        const picked =
          msg.includes('picked') || msg.includes('delivering') || msg.includes('cannot cancel');
        return { cancelled: false, alreadyPickedUp: picked, rawResponse: res.data };
      }
      return { cancelled: true, rawResponse: res.data };
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      if (msg.includes('picked') || msg.includes('cannot cancel')) {
        return { cancelled: false, alreadyPickedUp: true };
      }
      throw err;
    }
  }

  async getShipmentDetail(trackingCode: string): Promise<CarrierShipmentDetail> {
    const res = await this.requestGhn<{
      order_code?: string;
      status?: string;
      updated_date?: string;
      leadtime?: string;
      log?: Array<{ status?: string; updated_date?: string }>;
    }>('/v2/shipping-order/detail', { order_code: trackingCode }, GHN_API_TIMEOUT_MS);

    const status = res.data?.status?.trim();
    if (!status) {
      throw new Error('GHN getShipmentDetail returned empty status.');
    }

    const updatedRaw = res.data?.updated_date;
    const occurredAt =
      updatedRaw && !Number.isNaN(new Date(updatedRaw).getTime())
        ? new Date(updatedRaw)
        : new Date();
    const leadtime =
      res.data?.leadtime && !Number.isNaN(new Date(res.data.leadtime).getTime())
        ? new Date(res.data.leadtime)
        : null;

    return {
      trackingCode: res.data?.order_code ?? trackingCode,
      carrierStatus: status,
      occurredAt,
      expectedDeliveryAt: leadtime,
      rawResponse: res.data,
    };
  }

  async getPrintLabelUrl(
    trackingCode: string,
    format: ShipmentLabelFormat,
  ): Promise<{ labelUrl: string }> {
    const { endpoint } = this.getConfig();
    const res = await this.requestGhn<{ token?: string }>(
      '/v2/a5/gen-token',
      { order_codes: [trackingCode] },
      GHN_API_TIMEOUT_MS,
    );
    const printToken = res.data?.token?.trim();
    if (!printToken) {
      throw new Error('GHN gen-token did not return a print token.');
    }
    const base = endpoint.replace(/\/shiip\/public-api$/, '');
    const printPath = format === '80x80' ? 'print80x80' : 'printA5';
    return {
      labelUrl: `${base}/a5/public-api/${printPath}?token=${encodeURIComponent(printToken)}`,
    };
  }

  verifyWebhookRequest(
    headers: Record<string, string | string[] | undefined>,
    body: Record<string, unknown>,
  ): WebhookVerificationResult {
    const expectedToken = (
      process.env.GHN_WEBHOOK_TOKEN?.trim() ||
      process.env.GHN_TOKEN?.trim() ||
      ''
    );
    const expectedShopId = process.env.GHN_SHOP_ID?.trim() || '';

    const providedToken =
      readHeader(headers, 'x-ghn-webhook-token') ||
      readHeader(headers, 'x-webhook-token') ||
      readHeader(headers, 'token');

    if (!expectedToken) {
      return { valid: false, reason: 'GHN webhook token is not configured on server.' };
    }
    if (!providedToken || !safeEqual(expectedToken, providedToken)) {
      return { valid: false, reason: 'Invalid GHN webhook token.' };
    }

    if (expectedShopId) {
      const payloadShopId = body.ShopID ?? body.shop_id;
      if (
        payloadShopId !== undefined &&
        payloadShopId !== null &&
        String(payloadShopId).trim() !== expectedShopId
      ) {
        return { valid: false, reason: 'GHN webhook ShopID mismatch.' };
      }
    }

    return { valid: true };
  }

  parseWebhookPayload(body: Record<string, unknown>): ParsedGhnWebhook {
    const trackingCode = String(body.OrderCode ?? body.order_code ?? '').trim();
    const carrierStatus = String(body.Status ?? body.status ?? '').trim();
    const rawTime = body.Time ?? body.time ?? body.UpdatedDate;
    const parsedDate =
      typeof rawTime === 'string' || typeof rawTime === 'number'
        ? new Date(rawTime)
        : new Date();
    const occurredAt = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

    const descriptionRaw = body.Description ?? body.Reason ?? body.description ?? body.reason;
    const locationRaw = body.Warehouse ?? body.Location ?? body.location;
    const shopIdRaw = body.ShopID ?? body.shop_id;
    const codRaw = body.CODAmount ?? body.cod_amount;

    return {
      trackingCode,
      clientOrderCode: body.ClientOrderCode
        ? String(body.ClientOrderCode).trim()
        : null,
      carrierStatus,
      occurredAt,
      description: descriptionRaw ? String(descriptionRaw).trim().slice(0, 500) : null,
      location: locationRaw ? String(locationRaw).trim().slice(0, 255) : null,
      shopId: shopIdRaw !== undefined && shopIdRaw !== null ? Number(shopIdRaw) : null,
      codAmount: codRaw !== undefined && codRaw !== null ? Number(codRaw) : null,
    };
  }
}
