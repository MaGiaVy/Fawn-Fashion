import { forwardRef, Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { JobQueueModule } from '../job-queue/job-queue.module';
import { OrdersModule } from '../orders/orders.module';
import { CodPaymentAdapter } from './adapters/cod-payment.adapter';
import { MockZaloPayAdapter } from './adapters/mock-zalopay.adapter';
import { ZaloPaySandboxAdapter } from './adapters/zalopay-sandbox.adapter';
import { AdminPaymentsController } from './admin-payments.controller';
import {
  COD_GATEWAY_ADAPTER,
  ZALOPAY_GATEWAY_ADAPTER,
} from './payment-gateway-adapter.interface';
import { PaymentWebhooksController } from './payment-webhooks.controller';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import {
  assertPaymentSecurityConfig,
  isProductionEnvironment,
} from './payments.types';

@Module({
  imports: [forwardRef(() => OrdersModule), InventoryModule, JobQueueModule],
  controllers: [
    PaymentsController,
    PaymentWebhooksController,
    AdminPaymentsController,
  ],
  providers: [
    CodPaymentAdapter,
    {
      provide: COD_GATEWAY_ADAPTER,
      useExisting: CodPaymentAdapter,
    },
    {
      provide: ZALOPAY_GATEWAY_ADAPTER,
      useFactory: () => {
        assertPaymentSecurityConfig();
        const provider = (process.env.PAYMENT_PROVIDER ?? '').trim().toLowerCase();
        const hasRealKeys = Boolean(
          process.env.ZALOPAY_APP_ID?.trim() &&
            process.env.ZALOPAY_KEY1?.trim() &&
            process.env.ZALOPAY_KEY2?.trim(),
        );
        if (provider === 'zalopay' || (isProductionEnvironment() && provider !== 'mock')) {
          return new ZaloPaySandboxAdapter();
        }
        if (provider !== 'mock' && hasRealKeys && process.env.NODE_ENV !== 'test') {
          return new ZaloPaySandboxAdapter();
        }
        return new MockZaloPayAdapter();
      },
    },
    PaymentsService,
  ],
  exports: [PaymentsService, ZALOPAY_GATEWAY_ADAPTER, COD_GATEWAY_ADAPTER],
})
export class PaymentsModule {}
