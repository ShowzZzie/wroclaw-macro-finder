import React, { Suspense, lazy, useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";

import App from "./App";
import { prefetchLogos } from "./lib/logoSprite";
import "./styles/globals.css";

// Order Builder is a separate module, loaded only on its own route so the
// item finder's bundle and behaviour stay exactly as they were.
const OrdersApp = lazy(() => import("./modules/orders/OrdersApp"));

function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => {
      setHash(window.location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return hash;
}

function Root() {
  const hash = useHash();
  if (hash.startsWith("#/orders")) {
    return (
      <Suspense fallback={null}>
        <OrdersApp />
      </Suspense>
    );
  }
  return <App />;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <Root />
      <Toaster
        position="bottom-right"
        toastOptions={{
          style: {
            background: "hsl(var(--popover))",
            border: "var(--brutalist-border)",
            borderRadius: "0",
            color: "hsl(var(--popover-foreground))",
            boxShadow: "var(--brutalist-shadow)",
            fontFamily: "Space Grotesk, sans-serif",
          },
        }}
      />
    </QueryClientProvider>
  </React.StrictMode>,
);

prefetchLogos();
