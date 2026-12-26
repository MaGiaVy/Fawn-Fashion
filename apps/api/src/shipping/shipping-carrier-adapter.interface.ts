import type {
  ShipmentLabelFormat,
  ShippingFeeQuoteSource,
} from './shipping.types';

export const SHIPPING_CARRIER_ADAPTER = Symbol('SHIPPING_CARRIER_ADAPTER');

export interface CarrierCalculateFeeInput {
  fromProvinceId: number;
  fromDistrictId?: number | null;
  fromWardCode: string;
  toProvinceId: number;
  toDistrictId?: number | null;
  toWardCode: string;
  weightGrams: number;
  insuranceValue: number;
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
}

export interface CarrierCalculateFeeResult {
  shippingFee: bigint;
  serviceName: string;
  expectedDeliveryDate: Date;
  feeSource: Extract<ShippingFeeQuoteSource, 'GHN_LIVE' | 'GHN_MOCK'>;
  rawResponse?: unknown;
}

export interface CarrierCreateShipmentItem {
  name: string;
  code: string;
  quantity: number;
  price: number;
  weightGrams: number;
}

export interface CarrierCreateShipmentInput {
  clientOrderCode: string;
  fromName: string;
  fromPhone: string;
  fromAddress: string;
  fromProvinceId: number;
  fromDistrictId?: number | null;
  fromWardCode: string;
  toName: string;
  toPhone: string;
  toAddress: string;
  toProvinceId: number;
  toDistrictId?: number | null;
  toWardCode: string;
  weightGrams: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  codAmount: bigint;
  insuranceValue: bigint;
  requiredNote: string;
  note?: string | null;
  items: CarrierCreateShipmentItem[];
}

export interface CarrierCreateShipmentResult {
  trackingCode: string;
  actualCarrierFee: bigint;
  expectedDeliveryAt: Date | null;
  rawResponse?: unknown;
}

export interface CarrierShipmentDetail {
  trackingCode: string;
  carrierStatus: string;
  occurredAt: Date;
  description?: string | null;
  location?: string | null;
  expectedDeliveryAt?: Date | null;
  rawResponse?: unknown;
}

export interface ParsedGhnWebhook {
  trackingCode: string;
  clientOrderCode?: string | null;
  carrierStatus: string;
  occurredAt: Date;
  description?: string | null;
  location?: string | null;
  shopId?: number | null;
  codAmount?: number | null;
}

export interface WebhookVerificationResult {
  valid: boolean;
  reason?: string;
}

export interface ShippingCarrierAdapter {
  readonly carrierCode: string;
  readonly isMock: boolean;

  calculateFee(
    input: CarrierCalculateFeeInput,
  ): Promise<CarrierCalculateFeeResult>;

  createShipment(
    input: CarrierCreateShipmentInput,
  ): Promise<CarrierCreateShipmentResult>;

  cancelShipment(
    trackingCode: string,
  ): Promise<{ cancelled: boolean; alreadyPickedUp?: boolean; rawResponse?: unknown }>;

  getShipmentDetail(trackingCode: string): Promise<CarrierShipmentDetail>;

  getPrintLabelUrl(
    trackingCode: string,
    format: ShipmentLabelFormat,
  ): Promise<{ labelUrl: string }>;

  verifyWebhookRequest(
    headers: Record<string, string | string[] | undefined>,
    body: Record<string, unknown>,
  ): WebhookVerificationResult;

  parseWebhookPayload(body: Record<string, unknown>): ParsedGhnWebhook;
}
