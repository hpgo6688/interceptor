import * as AccountActions from "../actions/AccountActions";

const DataStoreUtils = {
  isUserAuthenticated: function (callback) {
    AccountActions.checkUserAuthState(callback);
  },

  authenticate: function () {
    return AccountActions.googleSignIn();
  },

  getValue: function (pathArray) {
    return new Promise((resolve, reject) => {
      try {
        AccountActions.getValue(pathArray, resolve);
      } catch (e) {
        reject(e);
      }
    });
  },

  setValue: function (pathArray, value) {
    return AccountActions.setValue(pathArray, value);
  },

  updateValueAsPromise: function (pathArray, value) {
    return AccountActions.updateValueAsPromise(pathArray, value);
  },
  updateValue: function (pathArray, value) {
    return AccountActions.updateValue(pathArray, value);
  },
};

export default DataStoreUtils;
