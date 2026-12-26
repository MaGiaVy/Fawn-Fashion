import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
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
import type { ShipmentLabelFormat } from '../shipping.types';

const DEFAULT_MOCK_WEBHOOK_TOKEN = 'ghn_dev_mock_webhook_token';

interface MockShipmentState {
  trackingCode: string;
  carrierStatus: string;
  occurredAt: Date;
  description: string | null;
  location: string | null;
  expectedDeliveryAt: Date;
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
 * Deterministic Mock GHN Adapter for local dev & CI tests (Issue #10).
 * Strictly forbidden in production via assertShippingSecurityConfig().
 */
@Injectable()
export class MockGhnAdapter implements ShippingCarrierAdapter {
  readonly carrierCode = 'GHN';
  readonly isMock = true;

  private readonly stateByTrackingCode = new Map<string, MockShipmentState>();
  private forceFeeFailure: Error | null = null;

  /** Test helper: simulate GHN API outage/timeout during fee calculation. */
  setForceFeeFailure(err: Error | null): void {
    this.forceFeeFailure = err;
  }

  /** Test helper: advance a mock shipment's carrier status for manual sync/reconcile tests. */
  setMockCarrierStatus(
    trackingCode: string,
    carrierStatus: string,
    options?: { occurredAt?: Date; description?: string | null; location?: string | null },
  ): void {
    const existing = this.stateByTrackingCode.get(trackingCode);
    this.stateByTrackingCode.set(trackingCode, {
      trackingCode,
      carrierStatus,
      occurredAt: options?.occurredAt ?? new Date(),
      description: options?.description ?? null,
      location: options?.location ?? 'Kho khai thác GHN TP.HCM',
      expectedDeliveryAt:
        existing?.expectedDeliveryAt ??
        new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
    });
  }

  getExpectedWebhookToken(): string {
    return (
      process.env.GHN_WEBHOOK_TOKEN?.trim() ||
      process.env.GHN_TOKEN?.trim() ||
      DEFAULT_MOCK_WEBHOOK_TOKEN
    );
  }

  async calculateFee(
    input: CarrierCalculateFeeInput,
  ): Promise<CarrierCalculateFeeResult> {
    if (this.forceFeeFailure) {
      throw this.forceFeeFailure;
    }

    const isIntraProvince = input.fromProvinceId === input.toProvinceId;
    const baseFee = isIntraProvince ? 22_000 : 32_000;
    const extraHalfKgSteps = Math.max(0, Math.ceil((input.weightGrams - 500) / 500));
    const weightSurcharge = extraHalfKgSteps * (isIntraProvince ? 3_500 : 5_000);
    const totalFee = BigInt(baseFee + weightSurcharge);

    const leadDays = isIntraProvince ? 2 : 4;
    const expectedDeliveryDate = new Date(
      Date.now() + leadDays * 24 * 60 * 60 * 1000,
    );

    return {
      shippingFee: totalFee,
      serviceName: 'Hàng nhẹ (GHN Tiêu chuẩn)',
      expectedDeliveryDate,
      feeSource: 'GHN_MOCK',
      rawResponse: {
        mock: true,
        intra_province: isIntraProvince,
        weight_grams: input.weightGrams,
        total: Number(totalFee),
      },
    };
  }

  async createShipment(
    input: CarrierCreateShipmentInput,
  ): Promise<CarrierCreateShipmentResult> {
    const suffix = randomBytes(4).toString('hex').toUpperCase();
    const trackingCode = `GHN${suffix}`;
    const feeQuote = await this.calculateFee({
      fromProvinceId: input.fromProvinceId,
      fromDistrictId: input.fromDistrictId,
      fromWardCode: input.fromWardCode,
      toProvinceId: input.toProvinceId,
      toDistrictId: input.toDistrictId,
      toWardCode: input.toWardCode,
      weightGrams: input.weightGrams,
      insuranceValue: Number(input.insuranceValue),
    });

    this.stateByTrackingCode.set(trackingCode, {
      trackingCode,
      carrierStatus: 'ready_to_pick',
      occurredAt: new Date(),
      description: 'Đã tạo vận đơn GHN (Mock).',
      location: 'Kho Fawn TP.HCM',
      expectedDeliveryAt: feeQuote.expectedDeliveryDate,
    });

    return {
      trackingCode,
      actualCarrierFee: feeQuote.shippingFee,
      expectedDeliveryAt: feeQuote.expectedDeliveryDate,
      rawResponse: {
        mock: true,
        order_code: trackingCode,
        total_fee: Number(feeQuote.shippingFee),
      },
    };
  }

  async cancelShipment(
    trackingCode: string,
  ): Promise<{ cancelled: boolean; alreadyPickedUp?: boolean; rawResponse?: unknown }> {
    const state = this.stateByTrackingCode.get(trackingCode);
    if (
      state &&
      !['ready_to_pick', 'picking', 'cancel'].includes(state.carrierStatus)
    ) {
      return {
        cancelled: false,
        alreadyPickedUp: true,
        rawResponse: { mock: true, status: state.carrierStatus },
      };
    }

    this.setMockCarrierStatus(trackingCode, 'cancel', {
      description: 'Vận đơn đã hủy trên GHN (Mock).',
    });
    return { cancelled: true, rawResponse: { mock: true, order_code: trackingCode } };
  }

  async getShipmentDetail(trackingCode: string): Promise<CarrierShipmentDetail> {
    const state = this.stateByTrackingCode.get(trackingCode);
    return {
      trackingCode,
      carrierStatus: state?.carrierStatus ?? 'ready_to_pick',
      occurredAt: state?.occurredAt ?? new Date(),
      description: state?.description ?? 'Đồng bộ trạng thái từ GHN (Mock).',
      location: state?.location ?? 'Kho khai thác GHN',
      expectedDeliveryAt:
        state?.expectedDeliveryAt ??
        new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      rawResponse: { mock: true, order_code: trackingCode },
    };
  }

  async getPrintLabelUrl(
    trackingCode: string,
    format: ShipmentLabelFormat,
  ): Promise<{ labelUrl: string }> {
    const printPath = format === '80x80' ? 'print80x80' : 'printA5';
    return {
      labelUrl: `https://dev-online-gateway.ghn.vn/a5/public-api/${printPath}?token=mock_${encodeURIComponent(trackingCode)}`,
    };
  }

  verifyWebhookRequest(
    headers: Record<string, string | string[] | undefined>,
    body: Record<string, unknown>,
  ): WebhookVerificationResult {
    const expectedToken = this.getExpectedWebhookToken();
    const providedToken =
      readHeader(headers, 'x-ghn-webhook-token') ||
      readHeader(headers, 'x-webhook-token') ||
      readHeader(headers, 'token');

    if (!providedToken || !safeEqual(expectedToken, providedToken)) {
      return { valid: false, reason: 'Invalid GHN webhook token.' };
    }

    const expectedShopId = process.env.GHN_SHOP_ID?.trim();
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
