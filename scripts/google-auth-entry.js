import { SocialLogin } from "@capgo/capacitor-social-login";

const WEB_CLIENT_ID = "1308266942-p74qq8qiu8rh5i83ihvs7b5rmo0g405h.apps.googleusercontent.com";
const IOS_CLIENT_ID = "1308266942-otl82gbe4jfoglce472aqobn0492clbt.apps.googleusercontent.com";
let initialization;

async function initialize() {
  if (!initialization) {
    initialization = SocialLogin.initialize({
      google: {
        webClientId: WEB_CLIENT_ID,
        iOSClientId: IOS_CLIENT_ID,
        iOSServerClientId: WEB_CLIENT_ID,
        mode: "online"
      }
    }).catch((error) => {
      initialization = undefined;
      throw error;
    });
  }
  await initialization;
}

async function signIn() {
  await initialize();
  const response = await SocialLogin.login({ provider: "google", options: {} });
  const credential = response?.result?.idToken;
  if (response?.result?.responseType !== "online" || typeof credential !== "string" || !credential) {
    throw new Error("Google не вернул ID Token. Повтори вход.");
  }
  return credential;
}

window.GTIGoogleAuth = Object.freeze({ initialize, signIn });
