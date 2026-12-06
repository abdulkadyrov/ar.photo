import { isWhatsAppPhone, normalizeWhatsAppPhone } from "../../shared/lib/whatsappPhone";
import { z } from "zod";

const strongPasswordSchema = z
  .string()
  .min(8, "Минимум 8 символов")
  .regex(/[a-z]/, "Добавьте строчную латинскую букву")
  .regex(/[A-Z]/, "Добавьте заглавную латинскую букву")
  .regex(/\d/, "Добавьте хотя бы одну цифру");

export const loginSchema = z.object({
  email: z.string().trim().email("Введите корректный email"),
  password: z.string().min(8, "Минимум 8 символов"),
});

export const registerSchema = z
  .object({
    whatsappPhone: z
      .string()
      .transform(normalizeWhatsAppPhone)
      .refine((value) => !value || isWhatsAppPhone(value), "Укажите номер с кодом страны")
      .optional(),
    fullName: z.string().trim().max(120, "Не более 120 символов").optional(),
    email: z.string().trim().email("Введите корректный email"),
    password: strongPasswordSchema,
    confirmPassword: z.string(),
    newsletterConsent: z.boolean().optional(),
    termsAccepted: z.boolean().refine(Boolean, "Подтвердите право на загружаемые материалы"),
  })
  .refine((value) => value.password === value.confirmPassword, {
    message: "Пароли не совпадают",
    path: ["confirmPassword"],
  });

export const resetPasswordSchema = z.object({
  email: z.string().trim().email("Введите корректный email"),
});

export const updatePasswordSchema = z
  .object({
    password: strongPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((value) => value.password === value.confirmPassword, {
    message: "Пароли не совпадают",
    path: ["confirmPassword"],
  });

export type LoginValues = z.infer<typeof loginSchema>;
export type RegisterValues = z.infer<typeof registerSchema>;
export type ResetPasswordValues = z.infer<typeof resetPasswordSchema>;
export type UpdatePasswordValues = z.infer<typeof updatePasswordSchema>;
