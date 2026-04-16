import { useEffect, useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/lib/AuthContext';
import { updateMyProfile } from '@/lib/storeApi';

const emailRegex = /^\S+@\S+\.\S+$/;

function normalizePhoneForSave(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('380')) return `+${digits.slice(0, 12)}`;
  if (digits.startsWith('0')) return `+38${digits.slice(0, 10)}`;
  if (digits.startsWith('38')) return `+${digits.slice(0, 12)}`;
  if (digits.length === 9) return `+380${digits}`;
  return `+38${digits.slice(0, 10)}`;
}

export default function AccountSettings() {
  const { user, profile, applyAuthPayload } = useAuth();
  const [isSaving, setIsSaving] = useState(false);
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '+38',
  });

  useEffect(() => {
    setForm({
      firstName: profile?.first_name || '',
      lastName: profile?.last_name || '',
      email: user?.email || '',
      phone: profile?.phone || '+38',
    });
  }, [profile, user]);

  const onChange = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSave = async (event) => {
    event.preventDefault();

    const firstName = form.firstName.trim();
    const lastName = form.lastName.trim();
    const email = form.email.trim().toLowerCase();
    const phone = normalizePhoneForSave(form.phone);

    if (!firstName) return toast.error("Введіть ім'я");
    if (!lastName) return toast.error('Введіть прізвище');
    if (!emailRegex.test(email)) return toast.error('Вкажіть коректний email');
    if (!/^\+380\d{9}$/.test(phone)) {
      return toast.error('Телефон має бути у форматі +380XXXXXXXXX');
    }

    setIsSaving(true);
    try {
      const payload = await updateMyProfile({
        firstName,
        lastName,
        email,
        phone,
      });

      applyAuthPayload(payload);
      setForm({
        firstName: payload.profile?.first_name || firstName,
        lastName: payload.profile?.last_name || lastName,
        email: payload.user?.email || email,
        phone: payload.profile?.phone || phone,
      });
      toast.success('Профіль успішно оновлено');
    } catch (error) {
      toast.error(error?.message || 'Не вдалося зберегти профіль');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card className="border-zinc-200 shadow-sm">
      <CardHeader>
        <CardTitle className="text-2xl">Налаштування профілю</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="firstName">Імʼя</Label>
              <Input
                id="firstName"
                value={form.firstName}
                onChange={(event) => onChange('firstName', event.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lastName">Прізвище</Label>
              <Input
                id="lastName"
                value={form.lastName}
                onChange={(event) => onChange('lastName', event.target.value)}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={form.email}
                onChange={(event) => onChange('email', event.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="phone">Телефон</Label>
              <Input
                id="phone"
                type="tel"
                value={form.phone}
                onChange={(event) => onChange('phone', event.target.value)}
                placeholder="+380XXXXXXXXX"
                required
              />
            </div>
          </div>

          <Button
            type="submit"
            disabled={isSaving}
            className="bg-orange-500 hover:bg-orange-600 text-white"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Збереження...
              </>
            ) : (
              <>
                <Save className="w-4 h-4 mr-2" />
                Зберегти
              </>
            )}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
