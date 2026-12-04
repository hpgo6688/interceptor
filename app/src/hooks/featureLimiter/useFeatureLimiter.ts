import { useDispatch } from "react-redux";
import { globalActions } from "store/slices/global/slice";
import { FeatureLimitType } from "./types";

// All premium feature limits are removed: every feature is unlimited and enabled for every user.
export const useFeatureLimiter = () => {
  const dispatch = useDispatch();

  const checkFeatureLimits = () => {
    dispatch(globalActions.updateUserLimitReached(false));
  };

  const checkIfFeatureLimitReached = (_featureLimitType: FeatureLimitType, _checkType: "breached" | "reached") => {
    return false;
  };

  const getFeatureLimitValue = (_featureLimitType: FeatureLimitType) => {
    return Infinity;
  };

  const getIsFeatureEnabled = (_featureLimitType: FeatureLimitType) => {
    return true;
  };

  return {
    checkFeatureLimits,
    getFeatureLimitValue,
    getIsFeatureEnabled,
    checkIfFeatureLimitReached,
  };
};
