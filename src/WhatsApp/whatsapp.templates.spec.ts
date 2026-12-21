import { depositRequestTemplate } from './whatsapp.templates';

describe('WhatsApp Templates', () => {
  it('depositRequestTemplate includes the requested Arabic deposit message and payment numbers', () => {
    const msg = depositRequestTemplate({
      orderRef: 'ORD-ABC123',
      customerName: 'سارة',
      phone: '01012345678',
      address: 'شارع التحرير',
      government: 'القاهرة',
      paymentMethod: 'cash',
      items: [
        {
          name: 'فستان صيفي',
          quantity: 1,
          unitPrice: 500,
          finalPrice: 500,
          color: 'أبيض',
          size: 'M',
        },
      ],
      subTotalEGP: 500,
      shippingFeeEGP: 50,
      totalEGP: 550,
    });

    expect(msg).toContain(
      'عشان نأكد طلب حضرتك ونبدأ نجهزه، بنحتاج ديبوزت حجز للتأكيد.',
    );
    expect(msg).toContain(
      'زي ما تحبي من الاجمالي وكل اللي حضرتك هتدفعه بيتخصم من إجمالي الطلب.',
    );
    expect(msg).toContain('حضرتك تقدر تحول من هنا:');
    expect(msg).toContain('📱 انستا باي: 01128560748');
    expect(msg).toContain('📱 فودافون كاش: 01286198016');
    expect(msg).toContain('باسم محمد علي');
    expect(msg).toContain(
      'أول ما حضرتك تحول، ياريت تبعتلنا سكرين شوت، وهنأكد طلب حضرتك فوراً 💖',
    );
    expect(msg).toContain(
      'لو لا قدر الله حضرتك مش هتستلمي، مصاريف الشحن مدفوعة مقدماً، فمتدفعيش للمندوب أي فلوس.',
    );
  });
});
