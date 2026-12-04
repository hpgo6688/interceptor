import React from "react";
import { PopconfirmProps } from "antd";
import { FeatureLimitType } from "hooks/featureLimiter/types";

interface PremiumFeatureProps {
  onContinue?: () => void;
  features?: FeatureLimitType[];
  children?: React.ReactNode;
  className?: string;
  popoverPlacement?: PopconfirmProps["placement"];
  disabled?: boolean;
  source?: string;
  featureName?: string;
  onClickCallback?: (e: any) => void;
  onUpgradeYourselfClickCallback?: () => void;
  onUpgradeForFreeClickCallback?: () => void;
}

// Premium gating has been removed: children are rendered as-is and always continue.
export const PremiumFeature: React.FC<PremiumFeatureProps> = ({ onContinue, children, onClickCallback }) => {
  return (
    <>
      {React.Children.map(children, (child) => {
        return React.cloneElement(child as React.ReactElement<any>, {
          onClick: (e: any) => {
            onClickCallback?.(e);
            onContinue?.();
          },
        });
      })}
    </>
  );
};
