import { useState, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Camera, Loader2, Check } from 'lucide-react';
import { useLanguage } from '@/i18n/LanguageContext';
import { toast } from 'sonner';
import { UserAvatar } from '@/components/profile/UserAvatar';
import { PRESET_AVATARS, getPresetAvatarData } from '@/components/profile/avatarPresets';

export { getPresetAvatarData };

interface AvatarUploadProps {
  userId: string;
  currentAvatarUrl: string | null;
  fullName: string | null;
  onAvatarUpdate: (url: string) => void;
}

export const AvatarUpload = ({ userId, currentAvatarUrl, fullName, onAvatarUpdate }: AvatarUploadProps) => {
  const { language } = useLanguage();
  const [uploading, setUploading] = useState(false);
  const [showPresets, setShowPresets] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const txt = {
    en: { uploadPhoto: 'Upload Photo', changePhoto: 'Change Photo', uploading: 'Uploading...', orChoose: 'Or choose an avatar', presets: 'Choose Avatar', hidePresets: 'Hide Avatars' },
    tr: { uploadPhoto: 'Fotoğraf Yükle', changePhoto: 'Fotoğrafı Değiştir', uploading: 'Yükleniyor...', orChoose: 'Veya bir avatar seç', presets: 'Avatar Seç', hidePresets: 'Avatarları Gizle' },
  };
  const t = txt[language] || txt.en;

  const handlePresetSelect = async (preset: (typeof PRESET_AVATARS)[number]) => {
    const presetUrl = `preset:${preset.id}`;
    try {
      const { error } = await supabase.from('profiles').update({ avatar_url: presetUrl }).eq('user_id', userId);
      if (error) throw error;
      onAvatarUpdate(presetUrl);
      toast.success(language === 'tr' ? 'Avatar güncellendi!' : 'Avatar updated!');
    } catch (error) {
      console.error('Avatar update error:', error);
      toast.error(language === 'tr' ? 'Avatar güncellenemedi' : 'Failed to update avatar');
    }
  };

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error('Please select an image file'); return; }
    if (file.size > 2 * 1024 * 1024) { toast.error('Image must be smaller than 2MB'); return; }

    setUploading(true);
    try {
      const fileExt = file.name.split('.').pop();
      const filePath = `${userId}/avatar.${fileExt}`;
      const { error: uploadError } = await supabase.storage.from('avatars').upload(filePath, file, { upsert: true });
      if (uploadError) throw uploadError;
      const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(filePath);
      const urlWithCacheBust = `${publicUrl}?t=${Date.now()}`;
      const { error: updateError } = await supabase.from('profiles').update({ avatar_url: urlWithCacheBust }).eq('user_id', userId);
      if (updateError) throw updateError;
      onAvatarUpdate(urlWithCacheBust);
      toast.success(language === 'tr' ? 'Profil fotoğrafı güncellendi!' : 'Profile photo updated!');
    } catch (error: any) {
      console.error('Upload error:', error);
      toast.error('Failed to upload photo');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-col items-center gap-4">
      {/* Current Avatar */}
      <div className="relative group">
        <UserAvatar
          name={fullName}
          src={currentAvatarUrl}
          size="xl"
          frameClassName="border-4 border-primary/20"
          alt={fullName || 'Profile'}
        />
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="absolute inset-0 flex items-center justify-center bg-black/50 rounded-full opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
        >
          {uploading ? <Loader2 className="w-6 h-6 text-white animate-spin" /> : <Camera className="w-6 h-6 text-white" />}
        </button>
      </div>

      <input ref={fileInputRef} type="file" accept="image/*" onChange={handleUpload} className="hidden" />

      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
          {uploading ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />{t.uploading}</>) : (<><Camera className="w-4 h-4 mr-2" />{currentAvatarUrl ? t.changePhoto : t.uploadPhoto}</>)}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setShowPresets(!showPresets)}>
          {showPresets ? t.hidePresets : t.presets}
        </Button>
      </div>

      {/* Animated Preset Avatar Grid */}
      {showPresets && (
        <div className="w-full max-w-md animate-fade-in">
          <p className="text-xs text-muted-foreground text-center mb-3">{t.orChoose}</p>
          <div className="grid grid-cols-5 gap-3">
            {PRESET_AVATARS.map((preset) => {
              const isSelected = currentAvatarUrl === `preset:${preset.id}`;
              return (
                <button
                  key={preset.id}
                  onClick={() => handlePresetSelect(preset)}
                  className={`relative w-14 h-14 rounded-full flex items-center justify-center text-2xl transition-all hover:scale-125 ${preset.animation} ${
                    isSelected ? 'ring-2 ring-primary ring-offset-2 ring-offset-background' : ''
                  }`}
                  style={{ backgroundColor: preset.bg }}
                >
                  {preset.emoji}
                  {isSelected && (
                    <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-primary flex items-center justify-center">
                      <Check className="w-3 h-3 text-primary-foreground" />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
