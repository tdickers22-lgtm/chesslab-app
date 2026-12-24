import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import './ui.css';

export type ButtonVariant = 'main' | 'plain' | 'quiet' | 'danger' | 'primary' | 'secondary' | 'ghost';

type Common = { variant?: ButtonVariant; size?: 'md' | 'sm' | 'icon'; className?: string; children?: ReactNode };

const cls = (variant: ButtonVariant, size: string, extra?: string) =>
  ['ui-btn', variant, size === 'md' ? '' : size, extra ?? ''].filter(Boolean).join(' ');

export function Button({ variant = 'main', size = 'md', className, children, type = 'button', ...rest }:
  Common & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={cls(variant, size, className)} {...rest}>{children}</button>;
}

export function ButtonLink({ to, variant = 'main', size = 'md', className, children, title }:
  Common & { to: string; title?: string }) {
  return <Link to={to} className={cls(variant, size, className)} title={title}>{children}</Link>;
}

export default Button;
