import { OrderDetailClient } from '@/components/orders/OrderDetailClient';

export const metadata = {
  title: 'Chi tiết đơn hàng | Fawn',
};

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ orderCode: string }>;
}) {
  const { orderCode } = await params;
  return <OrderDetailClient orderCode={decodeURIComponent(orderCode)} />;
}
