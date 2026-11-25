"use client";
// Driver App shell (task 18.1). Builds the controller in a client effect, follows its phase and routes between
// `CallSignSelect`, `Main`, `AudioFault` and the screens registered in `screen-router.ts`.
// (Req 1.6, 4.1-4.4, 5.1-5.14, 33.3, 45.1-45.14)

import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { driverLabels, driverLoadingMessage, entryUnavailableMessage } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { AudioFault } from "./AudioFault";
import { CallSignSelect } from "./CallSignSelect";
import { createBrowserDriverDeps } from "./browser-deps";
import { DriverController, type DriverViewModel } from "./driver-controller";
import { resolveScreen } from "../ticket-screens";
import { ScreenFocus } from "./ScreenFocus";
import { Main } from "./Main";
import { SCREEN_RENDERERS, type DriverScreenId, type ScreenRouter } from "./screen-router";
import { DECODER_MODULE_URL, ENCODER_MODULE_URL } from "./worklet-urls";
import styles from "./DriverApp.module.css";

export function DriverApp() {
  const [controller, setController] = useState<DriverController | null>(null);

  useEffect(() => {
    const c = new DriverController(
      createBrowserDriverDeps({ encoderModuleUrl: ENCODER_MODULE_URL, decoderModuleUrl: DECODER_MODULE_URL }),
    );
    setController(c);
    void c.init();
    return () => {
      c.dispose();
      setController(null);
    };
  }, []);

  if (!controller) return <Startup title={driverLabels.loadingTitle} message={driverLoadingMessage()} />;
  return <DriverShell controller={controller} />;
}

function DriverShell({ controller }: { controller: DriverController }) {
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getServerSnapshot);
  const [screen, setScreen] = useState<DriverScreenId | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const router = useMemo<ScreenRouter>(
    () => ({
      has: (id) => SCREEN_RENDERERS[id] !== undefined,
      open: (id) => {
        if (!SCREEN_RENDERERS[id]) return false;
        setScreen(id);
        return true;
      },
    }),
    [],
  );
  const closeScreen = useCallback(() => setScreen(null), []);

  const onTapStatus = useCallback(
    async (code: number) => {
      const result = await controller.tapStatus(code);
      if (result.kind === "open") {
        const button = controller.getSnapshot().buttons.find((b) => b.code === code);
        const opened = router.open(result.screen);
        setNotice(opened ? null : entryUnavailableMessage(button?.label ?? ""));
      } else if (result.kind === "failed") {
        setNotice(result.message);
      } else if (result.kind === "sent") {
        setNotice(null);
      }
    },
    [controller, router],
  );

  return (
    <>
      {renderPhase()}
      <ScreenFocus />
    </>
  );

  function renderPhase(): ReactNode {
    switch (view.phase) {
      case "LOADING":
        return <Startup title={driverLabels.loadingTitle} message={driverLoadingMessage()} />;
      case "CONFIG_ERROR":
        return (
          <Startup
            title={driverLabels.configErrorTitle}
            message={view.configError ?? ""}
            action={<Button variant="primary" onClick={() => void controller.init()}>{driverLabels.retry}</Button>}
            alert
          />
        );
      case "AUDIO_FAULT":
        return <AudioFault message={view.audioFault ?? ""} />;
      case "SELECT_CALL_SIGN":
        return <CallSignSelect view={view} onSelect={(callSign) => controller.selectCallSign(callSign)} />;
      case "READY":
        return (
          <ReadyScreens
            controller={controller}
            view={view}
            router={router}
            screen={screen}
            onCloseScreen={closeScreen}
            notice={notice}
            onTapStatus={onTapStatus}
          />
        );
    }
  }
}

interface ReadyScreensProps {
  controller: DriverController;
  view: DriverViewModel;
  router: ScreenRouter;
  screen: DriverScreenId | null;
  onCloseScreen: () => void;
  notice: string | null;
  onTapStatus: (code: number) => void;
}

/**
 * `Main` unless a registered screen is open or an Active Ticket revision was cancelled (Req 33.17). `resolveScreen`
 * closes the ticket view when the Active Ticket is gone and lets the cancellation notice replace the ticket view and
 * Directions. A requested screen that is replaced is also closed here, so it does not reopen after the notice.
 */
function ReadyScreens({ controller, view, router, screen, onCloseScreen, notice, onTapStatus }: ReadyScreensProps) {
  const open = resolveScreen(screen, view);
  useEffect(() => {
    if (screen !== null && open !== screen) onCloseScreen();
  }, [screen, open, onCloseScreen]);
  const render = open ? SCREEN_RENDERERS[open] : undefined;
  if (render) {
    return <>{render({ controller, view, onClose: onCloseScreen, onTapStatus, notice, onOpenScreen: router.open })}</>;
  }
  return <Main controller={controller} view={view} router={router} notice={notice} onTapStatus={onTapStatus} />;
}

interface StartupProps {
  title: string;
  message: string;
  action?: ReactNode;
  alert?: boolean;
}

function Startup({ title, message, action, alert }: StartupProps) {
  return (
    <main className={styles.startup} data-screen="Startup">
      <h1 tabIndex={-1} className={styles.title}>{title}</h1>
      <p className={styles.message} role={alert ? "alert" : "status"}>{message}</p>
      {action}
    </main>
  );
}
