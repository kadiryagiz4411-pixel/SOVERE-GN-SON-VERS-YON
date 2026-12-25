import { useState, useRef, useEffect } from 'react';
import { SUPPORT_CONTACT_PATH } from '@/config/supportChannel';
import { MessageCircle, X, Send, Loader2, Bot } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/i18n/LanguageContext';
import { PLAN_PRICES_USD, formatUsd, singlePassLabel } from '@/config/money';

const PRICE_FAQ = `We offer Standard (${formatUsd(PLAN_PRICES_USD.standard.monthly)}/mo or ${formatUsd(PLAN_PRICES_USD.standard.annual)}/year), Pro (${formatUsd(PLAN_PRICES_USD.pro.monthly)}/mo or ${formatUsd(PLAN_PRICES_USD.pro.annual)}/year), Elite (${formatUsd(PLAN_PRICES_USD.elite.monthly)}/mo or ${formatUsd(PLAN_PRICES_USD.elite.annual)}/year), and Enterprise (${formatUsd(PLAN_PRICES_USD.enterprise.monthly)}/mo or ${formatUsd(PLAN_PRICES_USD.enterprise.annual)}/year). Card payments are temporarily unavailable. Visit our Pricing page for details.`;

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

const FAQ: Record<string, { q: string[]; a: string }[]> = {
  en: [
    { q: ['pricing', 'cost', 'price', 'how much', 'plan'], a: PRICE_FAQ },
    { q: ['trial', 'free trial', 'try'], a: 'A free account includes a small number of generations. Paid plans are listed on the Pricing page. There is no guaranteed free Elite trial.' },
    { q: ['cancel', 'refund', 'money back'], a: 'Refunds follow the Refund Policy and Paddle buyer support at paddle.net. Mandatory consumer rights still apply. Cancellation stops future renewal at the end of the paid period. Open ' + SUPPORT_CONTACT_PATH + ' or see /refund.' },
    { q: ['how', 'work', 'use', 'start', 'begin'], a: `1. Try 2 free generations. No account needed\n2. Paste a job description in the dashboard\n3. Click Analyze to get a proposal that reads like a person wrote it\n4. Copy, download, or email the result. ${singlePassLabel()} if you just want to try once.` },
    { q: ['elite', 'strategy', 'analytics'], a: 'Elite includes multi-job proposal drafting, interview practice, outreach drafts, and an advisory fit estimate. No interview or job outcome is guaranteed.' },
    { q: ['pro', 'acceptance', 'score', 'probability'], a: 'Pro gives you an advisory fit estimate (%), company-specific drafting, tone selection, proposals from your 2,500 monthly credits, and proposal history. The estimate is not a prediction that an employer will accept the application.' },
    { q: ['tone', 'aggressive', 'calm', 'professional'], a: 'Pro and Elite users can choose from 4 tones: Professional, Aggressive, Calm, and Consistent. Each adjusts how your proposal reads to match different company cultures.' },
    { q: ['download', 'export', 'email', 'save'], a: 'You can copy, download as .txt, or email your proposal directly from the dashboard. Pro and Elite users can also save to their proposal history.' },
    { q: ['language', 'turkish', 'german', 'french'], a: 'Sovereign supports English, Turkish, German, and French. The engine detects the job posting language and drafts proposals to match.' },
    { q: ['contact', 'support', 'help', 'email'], a: 'Open the Contact page at ' + SUPPORT_CONTACT_PATH + '. We aim to reply within two business days.' },
  ],
  tr: [
    { q: ['fiyat', 'ücret', 'plan', 'kaç'], a: 'Standard, Pro, Elite ve Enterprise planlarımız var. Ödemeler güvenli ödeme sayfasında alınır. Detaylar için Fiyatlandırma sayfamızı ziyaret edin.' },
    { q: ['deneme', 'trial', 'ücretsiz'], a: 'Evet! Pro özellikleri için sınırlı ücretsiz deneme sunuyoruz. Kaydolduktan sonra panelinizdeki "Ücretsiz Deneme" bannerine bakın.' },
    { q: ['iptal', 'iade', 'para'], a: 'İadeler İade Politikası ve Paddle alıcı desteği (paddle.net) üzerinden yürür. Zorunlu tüketici hakları saklıdır. İptal, ödenen dönemin sonunda sonraki yenilemeyi durdurur. ' + SUPPORT_CONTACT_PATH + ' veya /refund.' },
    { q: ['nasıl', 'kullan', 'başla'], a: '1. Ücretsiz kayıt olun\n2. İş ilanını panele yapıştırın\n3. Analiz Et ile teklif alın\n4. Kopyalayın, indirin veya e-posta ile gönderin!' },
    { q: ['elite', 'strateji', 'analitik'], a: 'Elite; çoklu iş teklifi taslağı, mülakat pratiği, iletişim taslakları ve tavsiye niteliğinde bir uyum tahmini içerir. Mülakat veya iş sonucu garanti edilmez.' },
    { q: ['ton', 'agresif', 'sakin', 'profesyonel'], a: 'Pro ve Elite kullanıcılar 4 ton seçebilir: Profesyonel, Agresif, Sakin ve Tutarlı. Her biri teklif üslubunu farklı şirket kültürlerine uyacak şekilde ayarlar.' },
    { q: ['dil', 'türkçe', 'almanca', 'fransızca'], a: 'Sovereign İngilizce, Türkçe, Almanca ve Fransızca destekler. Motor iş ilanı dilini algılayıp buna göre teklif üretir.' },
    { q: ['iletişim', 'destek', 'yardım'], a: 'Bize ' + SUPPORT_CONTACT_PATH + ' sayfasından ulaşabilirsiniz. İki iş günü içinde yanıt vermeyi hedefliyoruz.' },
  ],
};

export const SupportChatbot = () => {
  const { language } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const faq = FAQ[language] || FAQ.en;

  const greeting = language === 'tr'
    ? 'Merhaba! 👋 Sovereign hakkında sorularınızı yanıtlamak için buradayım. Nasıl yardımcı olabilirim?'
    : 'Hi! 👋 I\'m here to help with questions about Sovereign. How can I assist you?';

  const noMatch = language === 'tr'
    ? 'Bu konuda kesin bir yanıt bulamadım. Daha detaylı yardım için ' + SUPPORT_CONTACT_PATH + ' sayfasını kullanabilirsiniz. Fiyatlandırma, özellikler veya nasıl kullanılır gibi konularda sorabilirsiniz!'
    : 'I couldn\'t find a specific answer for that. For detailed help, open the Contact page. You can ask about pricing, features, or how to get started!';

  useEffect(() => {
    if (isOpen && messages.length === 0) {
      setMessages([{ role: 'assistant', content: greeting }]);
    }
  }, [isOpen]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const findAnswer = (q: string): string => {
    const lower = q.toLowerCase();
    for (const item of faq) {
      if (item.q.some(keyword => lower.includes(keyword))) {
        return item.a;
      }
    }
    return noMatch;
  };

  const handleSend = () => {
    if (!input.trim()) return;
    const userMsg: Message = { role: 'user', content: input.trim() };
    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setIsTyping(true);

    setTimeout(() => {
      const answer = findAnswer(userMsg.content);
      setMessages(prev => [...prev, { role: 'assistant', content: answer }]);
      setIsTyping(false);
    }, 600);
  };

  return (
    <>
      {/* FAB */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="fixed bottom-24 right-4 lg:bottom-6 lg:right-6 z-50 w-12 h-12 rounded-full bg-primary text-primary-foreground shadow-lg hover:shadow-xl transition-all flex items-center justify-center"
        aria-label="Support chat"
      >
        {isOpen ? <X className="w-5 h-5" /> : <MessageCircle className="w-5 h-5" />}
      </button>

      {/* Chat Panel */}
      {isOpen && (
        <div className="fixed bottom-40 right-4 lg:bottom-20 lg:right-6 z-50 w-80 max-h-[420px] rounded-2xl border border-border bg-card shadow-2xl flex flex-col overflow-hidden">
          {/* Header */}
          <div className="px-4 py-3 bg-primary text-primary-foreground flex items-center gap-2">
            <Bot className="w-5 h-5" />
            <div>
              <p className="text-sm font-semibold">Sovereign Support</p>
              <p className="text-xs opacity-80">{language === 'tr' ? 'Yardım & SSS' : 'Help & FAQ'}</p>
            </div>
          </div>

          {/* Messages */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-3 max-h-[280px]">
            {messages.map((msg, i) => (
              <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] px-3 py-2 rounded-xl text-sm whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-primary text-primary-foreground rounded-br-sm'
                    : 'bg-muted text-foreground rounded-bl-sm'
                }`}>
                  {msg.content}
                </div>
              </div>
            ))}
            {isTyping && (
              <div className="flex justify-start">
                <div className="bg-muted text-muted-foreground px-3 py-2 rounded-xl text-sm flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {language === 'tr' ? 'Yazıyor...' : 'Typing...'}
                </div>
              </div>
            )}
          </div>

          {/* Input */}
          <div className="p-2 border-t border-border flex gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              placeholder={language === 'tr' ? 'Sorunuzu yazın...' : 'Ask a question...'}
              className="flex-1 bg-background border border-input rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <Button size="icon" onClick={handleSend} disabled={!input.trim()}>
              <Send className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}
    </>
  );
};
