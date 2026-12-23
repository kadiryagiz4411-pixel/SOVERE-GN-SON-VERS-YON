import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { SAFE_VIEWPORT } from '@/lib/motionViewport';
import { Upload, FileText, Shield, Sparkles, ArrowRight, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { trackEvent } from '@/lib/analytics';

type Phase = 'input' | 'analyzing' | 'result';

export const AcceptancePredictorSection = () => {
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>('input');
  const [jobDesc, setJobDesc] = useState('');
  const [dragOver, setDragOver] = useState(false);

  const handleAnalyze = () => {
    if (!jobDesc.trim()) return;
    trackEvent('acceptance_predictor_start');
    setPhase('analyzing');
  };

  useEffect(() => {
    if (phase !== 'analyzing') return;
    const timer = setTimeout(() => {
      setPhase('result');
    }, 2800);
    return () => clearTimeout(timer);
  }, [phase]);

  const handleReveal = () => {
    trackEvent('acceptance_predictor_reveal_cta');
    navigate('/auth?mode=signup');
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) {
      setJobDesc(`[${file.name} was selected. This page did not read the file. Paste the job description to continue.]`);
      trackEvent('acceptance_predictor_file_drop');
    }
  };

  return (
    <section className="py-20 md:py-28 bg-background relative overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-b from-card/20 via-transparent to-card/20" />
      <div className="container mx-auto px-4 relative z-10">
        <div className="text-center mb-10">
          <motion.div
            initial={{ opacity: 1, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={SAFE_VIEWPORT}
          >
            <h2 className="text-3xl md:text-5xl font-bold text-foreground mb-4">
              Check your <span className="text-gradient-gold">job fit</span>
            </h2>
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
              Paste a job description to start an AI-powered fit and ATS compatibility analysis. Results are estimates to help you improve your application, not predictions of an employer's decision.
            </p>
          </motion.div>
        </div>

        <div className="max-w-2xl mx-auto">
          <AnimatePresence mode="wait">
            {phase === 'input' && (
              <motion.div
                key="input"
                initial={{ opacity: 1, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className="space-y-4"
              >
                <div
                  onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleDrop}
                  className={`relative rounded-2xl border-2 border-dashed transition-colors p-6 text-center ${
                    dragOver ? 'border-primary bg-primary/5' : 'border-border bg-card/50'
                  }`}
                >
                  <Upload className="w-8 h-8 text-muted-foreground mx-auto mb-3" />
                  <p className="text-sm text-muted-foreground mb-4">
                    Drop your CV/Resume here or paste the job description below
                  </p>
                  <Textarea
                    value={jobDesc}
                    onChange={(e) => setJobDesc(e.target.value)}
                    placeholder="Paste the job description here..."
                    className="min-h-[120px] bg-background/50 border-border resize-none"
                    maxLength={5000}
                  />
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground sm:gap-4">
                    <span className="flex items-center gap-1"><Shield className="w-3 h-3" /> Privacy-focused</span>
                    <span className="flex items-center gap-1"><FileText className="w-3 h-3" /> ATS-focused analysis</span>
                  </div>
                  <Button
                    variant="gold"
                    size="lg"
                    disabled={!jobDesc.trim()}
                    onClick={handleAnalyze}
                    className="group w-full whitespace-normal sm:w-auto"
                  >
                    <Sparkles className="w-4 h-4 mr-2" />
                    Analyze job fit
                    <ArrowRight className="w-4 h-4 ml-2 transition-transform group-hover:translate-x-1" />
                  </Button>
                </div>
              </motion.div>
            )}

            {phase === 'analyzing' && (
              <motion.div
                key="analyzing"
                initial={{ opacity: 1, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="bg-card border border-border rounded-2xl p-10 text-center"
              >
                <div className="relative w-28 h-28 mx-auto mb-6">
                  <svg className="w-full h-full animate-spin" style={{ animationDuration: '3s' }} viewBox="0 0 100 100">
                    <circle cx="50" cy="50" r="42" fill="none" stroke="hsl(var(--muted))" strokeWidth="6" />
                    <circle cx="50" cy="50" r="42" fill="none" stroke="hsl(var(--primary))" strokeWidth="6"
                      strokeDasharray="132 132" strokeLinecap="round" />
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Sparkles className="w-8 h-8 text-primary animate-pulse" />
                  </div>
                </div>
                <h3 className="text-xl font-semibold text-foreground mb-2">Nothing has been scored yet</h3>
                <p className="text-sm text-muted-foreground">The fit analysis runs after you create an account. This step does not score the listing.</p>
              </motion.div>
            )}

            {phase === 'result' && (
              <motion.div
                key="result"
                initial={{ opacity: 1, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="bg-card border border-border rounded-2xl p-8 text-center relative overflow-hidden"
              >
                <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
                  <Sparkles className="h-8 w-8 text-primary" />
                </div>
                <h3 className="mb-2 text-xl font-semibold text-foreground">Your job description is ready</h3>
                <p className="mx-auto mb-6 max-w-md text-sm text-muted-foreground">
                  Create a free account to run the AI-powered fit and ATS compatibility analysis against your CV.
                  The analysis highlights keyword gaps and suggested improvements. It does not guarantee interviews or hiring outcomes.
                </p>
                <div className="mb-6 flex justify-center">
                  <Button
                    variant="gold"
                    size="lg"
                    onClick={handleReveal}
                    className="group shadow-lg"
                  >
                    <Lock className="w-4 h-4 mr-2" />
                    Create free account to run the analysis
                    <ArrowRight className="w-4 h-4 ml-2 transition-transform group-hover:translate-x-1" />
                  </Button>
                </div>

                <button
                  onClick={() => { setPhase('input'); setJobDesc(''); }}
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  Try another job description
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
};
