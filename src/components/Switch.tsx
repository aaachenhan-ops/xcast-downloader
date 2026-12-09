import React from 'react';
import { motion } from 'motion/react';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  size?: 'sm' | 'md';
}

export const Switch: React.FC<SwitchProps> = ({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  size = 'md',
}) => {
  const isSmall = size === 'sm';
  const trackCls = isSmall ? 'w-8 h-[19px] p-[2px]' : 'w-10 h-[22px] p-[2px]';
  const thumbCls = isSmall ? 'w-[15px] h-[15px]' : 'w-[18px] h-[18px]';
  const translateX = isSmall ? 13 : 18;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onChange(!checked);
      }}
      className={`relative inline-flex items-center rounded-full shrink-0 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${trackCls} ${
        checked
          ? 'bg-[var(--accent)]'
          : 'bg-[var(--switch-off)]'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      <motion.span
        animate={{ x: checked ? translateX : 0 }}
        transition={{ type: 'spring', stiffness: 520, damping: 34 }}
        className={`${thumbCls} rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.24)] block`}
      />
    </button>
  );
};
