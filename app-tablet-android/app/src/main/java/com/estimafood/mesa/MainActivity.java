package com.estimafood.mesa;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.Calendar;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Cardápio de Mesa: deixa o tablet só com o cardápio da loja (totem.html),
 * em tela cheia, com a tela sempre ligada, e abre sozinho quando o tablet liga.
 *
 * - Primeira vez: pede o código da loja (o mesmo do link do cardápio) e uma senha.
 * - Menu do dono: tocar 5 vezes seguidas no canto de cima, à esquerda, e digitar a senha.
 * - Sem internet: mostra um aviso e tenta de novo sozinho.
 */
public class MainActivity extends Activity {

    private static final String SERVIDOR_PADRAO = "https://estimafood.evocrm.sbs";
    private static final int ROXO = Color.parseColor("#7B2CBF");
    private static final int FUNDO = Color.parseColor("#141217");

    private SharedPreferences prefs;
    private final Handler principal = new Handler(Looper.getMainLooper());
    private final ExecutorService rede = Executors.newSingleThreadExecutor();

    private FrameLayout raiz;
    private WebView web;
    private View avisoSemRede;
    private TextView avisoSemRedeTxt;
    private boolean erroNaPagina = false;

    // canto secreto
    private int toques = 0;
    private long primeiroToque = 0;

    // ───────────────────────── Ciclo de vida ─────────────────────────
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("mesa", Context.MODE_PRIVATE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        mostrarPorCimaDoBloqueio();
        aplicarOrientacao();
        raiz = new FrameLayout(this);
        raiz.setBackgroundColor(FUNDO);
        setContentView(raiz);
        if (slug().isEmpty()) telaConfig(null);
        else abrirCardapio();
        principal.postDelayed(vigia, 60_000);
    }

    @Override
    protected void onResume() {
        super.onResume();
        esconderBarras();
        if (web != null) web.onResume();
    }

    @Override
    protected void onPause() {
        // Não pausa a página: o cardápio continua vivo (vigia da mesa, slides)
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        principal.removeCallbacksAndMessages(null);
        rede.shutdownNow();
        if (web != null) { try { web.destroy(); } catch (Exception e) { } }
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) esconderBarras();
    }

    // Voltar não fecha o app (o cliente não sai do cardápio sem querer)
    @Override
    public void onBackPressed() { }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_MENU) { pedirSenha(); return true; }
        return super.onKeyDown(keyCode, event);
    }

    @SuppressWarnings("deprecation")
    private void esconderBarras() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    @SuppressWarnings("deprecation")
    private void mostrarPorCimaDoBloqueio() {
        // Quando abre sozinho ao ligar, aparece mesmo com a tela de bloqueio
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD);
        }
    }

    // ───────────────────────── Preferências ─────────────────────────
    private String slug() { return prefs.getString("slug", ""); }
    private String senha() { return prefs.getString("senha", "1234"); }
    private String servidor() {
        String s = prefs.getString("servidor", SERVIDOR_PADRAO);
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        return s.isEmpty() ? SERVIDOR_PADRAO : s;
    }
    private String urlCardapio() {
        String s = slug();
        try { s = URLEncoder.encode(s, "UTF-8"); } catch (Exception e) { }
        return servidor() + "/totem.html?slug=" + s;
    }

    private void aplicarOrientacao() {
        String o = prefs.getString("orientacao", "auto");
        if ("deitado".equals(o)) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        else if ("empe".equals(o)) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
        else setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR);
    }

    // ───────────────────────── Cardápio ─────────────────────────
    @SuppressLint("SetJavaScriptEnabled")
    private void abrirCardapio() {
        raiz.removeAllViews();
        if (web != null) { try { web.destroy(); } catch (Exception e) { } }
        web = new WebView(this);
        web.setBackgroundColor(FUNDO);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);           // a mesa escolhida fica salva no tablet
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= 21) s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setUserAgentString(s.getUserAgentString() + " EstimaFoodMesa/1");
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setLongClickable(false);
        web.setHapticFeedbackEnabled(false);
        web.setOnLongClickListener(new View.OnLongClickListener() {
            @Override public boolean onLongClick(View v) { return true; } // sem menu de copiar/colar
        });
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, String url) { return bloquearFora(url); }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return bloquearFora(r.getUrl().toString());
            }

            @Override
            public void onPageStarted(WebView v, String url, android.graphics.Bitmap f) { erroNaPagina = false; }

            @Override
            public void onPageFinished(WebView v, String url) {
                if (!erroNaPagina) esconderSemRede();
            }

            @SuppressWarnings("deprecation")
            @Override
            public void onReceivedError(WebView v, int codigo, String desc, String url) {
                if (url != null && url.equals(v.getUrl())) semRede();
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) semRede();
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                // A página travou: monta tudo de novo em vez de fechar o app
                principal.post(new Runnable() { @Override public void run() { abrirCardapio(); } });
                return true;
            }
        });
        raiz.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        montarAvisoSemRede();
        montarCantoSecreto();
        web.loadUrl(urlCardapio());
        prefs.edit().putInt("dia_recarga", Calendar.getInstance().get(Calendar.DAY_OF_YEAR)).apply();
    }

    /** Só o sistema abre dentro do app; WhatsApp, Instagram etc. ficam bloqueados no tablet. */
    private boolean bloquearFora(String url) {
        if (url == null) return true;
        try {
            Uri u = Uri.parse(url), base = Uri.parse(servidor());
            String h = u.getHost();
            return h == null || !h.equalsIgnoreCase(base.getHost());
        } catch (Exception e) { return true; }
    }

    private void montarAvisoSemRede() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(FUNDO);
        box.setPadding(dp(40), dp(40), dp(40), dp(40));
        TextView t = texto("Sem internet", 34, true);
        avisoSemRedeTxt = texto("Confira o Wi-Fi do tablet. O cardápio volta sozinho assim que a internet voltar.", 18, false);
        avisoSemRedeTxt.setAlpha(0.75f);
        avisoSemRedeTxt.setPadding(0, dp(12), 0, dp(28));
        Button b = botao("Tentar agora", true);
        b.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { recarregar(); } });
        box.addView(t); box.addView(avisoSemRedeTxt); box.addView(b, new LinearLayout.LayoutParams(dp(260), dp(60)));
        box.setVisibility(View.GONE);
        box.setClickable(true);
        avisoSemRede = box;
        raiz.addView(box, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void semRede() {
        erroNaPagina = true;
        if (avisoSemRede != null) avisoSemRede.setVisibility(View.VISIBLE);
        principal.removeCallbacks(tentarDeNovo);
        principal.postDelayed(tentarDeNovo, 8000);
    }

    private void esconderSemRede() {
        principal.removeCallbacks(tentarDeNovo);
        if (avisoSemRede != null) avisoSemRede.setVisibility(View.GONE);
    }

    private final Runnable tentarDeNovo = new Runnable() {
        @Override public void run() {
            if (temInternet()) recarregar();
            else principal.postDelayed(this, 8000);
        }
    };

    private void recarregar() {
        if (web == null) { abrirCardapio(); return; }
        erroNaPagina = false;
        web.loadUrl(urlCardapio());
    }

    @SuppressWarnings("deprecation")
    private boolean temInternet() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            NetworkInfo n = cm != null ? cm.getActiveNetworkInfo() : null;
            return n != null && n.isConnected();
        } catch (Exception e) { return true; }
    }

    /** Recarrega o cardápio de madrugada (pega as atualizações do sistema) e volta para a frente. */
    private final Runnable vigia = new Runnable() {
        @Override public void run() {
            Calendar c = Calendar.getInstance();
            int hoje = c.get(Calendar.DAY_OF_YEAR);
            if (web != null && c.get(Calendar.HOUR_OF_DAY) == 4 && prefs.getInt("dia_recarga", -1) != hoje) {
                prefs.edit().putInt("dia_recarga", hoje).apply();
                recarregar();
            }
            principal.postDelayed(this, 60_000);
        }
    };

    // ───────────────────────── Menu escondido do dono ─────────────────────────
    private void montarCantoSecreto() {
        View canto = new View(this);
        canto.setOnTouchListener(new View.OnTouchListener() {
            @Override public boolean onTouch(View v, MotionEvent e) {
                if (e.getAction() != MotionEvent.ACTION_DOWN) return false;
                long agora = System.currentTimeMillis();
                if (agora - primeiroToque > 3000) { toques = 0; primeiroToque = agora; }
                toques++;
                if (toques >= 5) { toques = 0; pedirSenha(); return true; }
                return false; // o toque normal segue para o cardápio
            }
        });
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(dp(70), dp(70));
        lp.gravity = Gravity.TOP | Gravity.START;
        raiz.addView(canto, lp);
    }

    private void pedirSenha() {
        final EditText campo = new EditText(this);
        campo.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        campo.setHint("Senha do tablet");
        campo.setGravity(Gravity.CENTER);
        new AlertDialog.Builder(this)
            .setTitle("Menu do dono")
            .setView(comMargem(campo))
            .setPositiveButton("Entrar", new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int w) {
                    if (campo.getText().toString().trim().equals(senha())) menuDono();
                    else aviso("Senha errada.");
                }
            })
            .setNegativeButton("Cancelar", null)
            .setOnDismissListener(new DialogInterface.OnDismissListener() {
                @Override public void onDismiss(DialogInterface d) { esconderBarras(); }
            })
            .show();
    }

    private void menuDono() {
        final boolean fixado = estaFixado();
        final String[] itens = {
            "Recarregar o cardápio",
            "Trocar a loja",
            "Girar a tela (agora: " + nomeOrientacao() + ")",
            fixado ? "Soltar o app (deixar sair)" : "Fixar o app (ninguém sai do cardápio)",
            "Liberar abrir sozinho ao ligar",
            "Trocar a senha do tablet",
            "Configurações do Android",
            "Fechar o app"
        };
        new AlertDialog.Builder(this)
            .setTitle("Cardápio de Mesa · " + slug())
            .setItems(itens, new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int i) {
                    switch (i) {
                        case 0: recarregar(); break;
                        case 1: telaConfig(slug()); break;
                        case 2: escolherOrientacao(); break;
                        case 3: if (fixado) soltar(); else fixar(); break;
                        case 4: pedirPermissaoAbrir(); break;
                        case 5: trocarSenha(); break;
                        case 6: soltar(); try { startActivity(new Intent(Settings.ACTION_SETTINGS)); } catch (Exception e) { } break;
                        case 7: soltar(); finishAffinity(); break;
                    }
                }
            })
            .setOnDismissListener(new DialogInterface.OnDismissListener() {
                @Override public void onDismiss(DialogInterface d) { esconderBarras(); }
            })
            .show();
    }

    private String nomeOrientacao() {
        String o = prefs.getString("orientacao", "auto");
        return "deitado".equals(o) ? "deitado" : "empe".equals(o) ? "em pé" : "automático";
    }

    private void escolherOrientacao() {
        final String[] nomes = {"Automático (gira com o tablet)", "Sempre deitado", "Sempre em pé"};
        final String[] valores = {"auto", "deitado", "empe"};
        new AlertDialog.Builder(this)
            .setTitle("Posição da tela")
            .setItems(nomes, new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int i) {
                    prefs.edit().putString("orientacao", valores[i]).apply();
                    aplicarOrientacao();
                }
            })
            .show();
    }

    private void trocarSenha() {
        final EditText campo = new EditText(this);
        campo.setInputType(InputType.TYPE_CLASS_NUMBER);
        campo.setHint("Nova senha (só números)");
        campo.setGravity(Gravity.CENTER);
        new AlertDialog.Builder(this)
            .setTitle("Senha do tablet")
            .setView(comMargem(campo))
            .setPositiveButton("Salvar", new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int w) {
                    String v = campo.getText().toString().trim();
                    if (v.length() < 4) { aviso("Use pelo menos 4 números."); return; }
                    prefs.edit().putString("senha", v).apply();
                    aviso("Senha trocada.");
                }
            })
            .setNegativeButton("Cancelar", null)
            .show();
    }

    // Fixar o app: o Android trava o tablet neste app (pede confirmação uma vez)
    private void fixar() {
        if (Build.VERSION.SDK_INT < 21) return;
        try { startLockTask(); } catch (Exception e) { aviso("Este tablet não deixa fixar o app."); }
    }

    private void soltar() {
        if (Build.VERSION.SDK_INT < 21) return;
        try { if (estaFixado()) stopLockTask(); } catch (Exception e) { }
    }

    @SuppressWarnings("deprecation")
    private boolean estaFixado() {
        try {
            ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
            if (am == null) return false;
            if (Build.VERSION.SDK_INT >= 23) return am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE;
            return am.isInLockTaskMode();
        } catch (Exception e) { return false; }
    }

    private boolean precisaPermissaoAbrir() {
        return Build.VERSION.SDK_INT >= 23 && !Settings.canDrawOverlays(this);
    }

    private void pedirPermissaoAbrir() {
        if (!precisaPermissaoAbrir()) { aviso("Já está liberado: o cardápio abre sozinho quando o tablet liga."); return; }
        try {
            startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
        } catch (Exception e) {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION)); }
            catch (Exception x) { aviso("Este tablet não tem essa opção. Abra o app pelo ícone depois de ligar."); }
        }
    }

    // ───────────────────────── Primeira configuração ─────────────────────────
    private EditText campoLoja, campoSenha;
    private TextView msgConfig;
    private Button btConectar;

    private void telaConfig(String lojaAtual) {
        soltar();
        raiz.removeAllViews();
        if (web != null) { try { web.destroy(); } catch (Exception e) { } web = null; }

        ScrollView rolagem = new ScrollView(this);
        rolagem.setFillViewport(true);
        LinearLayout tudo = new LinearLayout(this);
        tudo.setOrientation(LinearLayout.VERTICAL);
        tudo.setGravity(Gravity.CENTER);
        tudo.setPadding(dp(32), dp(40), dp(32), dp(40));

        LinearLayout cartao = new LinearLayout(this);
        cartao.setOrientation(LinearLayout.VERTICAL);
        cartao.setPadding(dp(36), dp(36), dp(36), dp(32));
        GradientDrawable fundo = new GradientDrawable();
        fundo.setColor(Color.parseColor("#1F1B24"));
        fundo.setCornerRadius(dp(28));
        fundo.setStroke(dp(1), Color.parseColor("#2E2934"));
        cartao.setBackground(fundo);

        TextView tit = texto("Cardápio de Mesa", 34, true);
        tit.setGravity(Gravity.START);
        TextView sub = texto("Digite o código da loja, o mesmo que aparece no link do cardápio (depois de slug=). Também pode colar o link inteiro do tablet.", 16, false);
        sub.setGravity(Gravity.START);
        sub.setAlpha(0.72f);
        sub.setPadding(0, dp(8), 0, dp(24));

        campoLoja = campo("Código da loja ou link do tablet", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        if (lojaAtual != null) campoLoja.setText(lojaAtual);
        campoSenha = campo("Senha do tablet (para o menu do dono)", InputType.TYPE_CLASS_NUMBER);
        campoSenha.setText(senha());

        msgConfig = texto("", 15, false);
        msgConfig.setGravity(Gravity.START);
        msgConfig.setTextColor(Color.parseColor("#FCA5A5"));
        msgConfig.setPadding(0, dp(10), 0, dp(6));

        btConectar = botao("Conectar", true);
        btConectar.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { conectar(); } });

        TextView dica = texto("Menu do dono depois: toque 5 vezes seguidas no canto de cima, à esquerda, e digite a senha.", 13, false);
        dica.setGravity(Gravity.START);
        dica.setAlpha(0.5f);
        dica.setPadding(0, dp(18), 0, 0);

        TextView trocarSrv = texto("Endereço do sistema: " + servidor(), 13, false);
        trocarSrv.setGravity(Gravity.START);
        trocarSrv.setAlpha(0.45f);
        trocarSrv.setPadding(0, dp(10), 0, 0);
        trocarSrv.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { perguntarServidor(); } });

        cartao.addView(tit);
        cartao.addView(sub);
        cartao.addView(campoLoja, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(58)));
        LinearLayout.LayoutParams lpSenha = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(58));
        lpSenha.topMargin = dp(12);
        cartao.addView(campoSenha, lpSenha);
        cartao.addView(msgConfig);
        cartao.addView(btConectar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(60)));
        cartao.addView(dica);
        cartao.addView(trocarSrv);

        tudo.addView(cartao, new LinearLayout.LayoutParams(Math.min(dp(560), getResources().getDisplayMetrics().widthPixels - dp(48)), ViewGroup.LayoutParams.WRAP_CONTENT));
        rolagem.addView(tudo, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        raiz.addView(rolagem, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    /** Aceita "acaidalory" ou o link inteiro ".../totem.html?slug=acaidalory". */
    private void conectar() {
        String v = campoLoja.getText().toString().trim();
        String srv = servidor();
        String s = v;
        if (v.contains("slug=")) {
            try {
                Uri u = Uri.parse(v.startsWith("http") ? v : "https://" + v);
                s = u.getQueryParameter("slug");
                if (u.getHost() != null) srv = u.getScheme() + "://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "");
            } catch (Exception e) { }
        }
        if (s == null) s = "";
        s = s.trim().toLowerCase();
        final String pin = campoSenha.getText().toString().trim();
        if (s.isEmpty()) { msgConfig.setText("Digite o código da loja."); return; }
        if (pin.length() < 4) { msgConfig.setText("A senha precisa ter pelo menos 4 números."); return; }
        msgConfig.setTextColor(Color.parseColor("#C4B5FD"));
        msgConfig.setText("Conferindo a loja...");
        btConectar.setEnabled(false);
        final String fSlug = s, fSrv = srv;
        rede.execute(new Runnable() { @Override public void run() {
            int codigo = 0; boolean ativo = false;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(fSrv + "/api/tablet/config?slug=" + URLEncoder.encode(fSlug, "UTF-8")).openConnection();
                c.setConnectTimeout(12000); c.setReadTimeout(12000);
                codigo = c.getResponseCode();
                if (codigo == 200) {
                    InputStream in = c.getInputStream();
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buf = new byte[4096]; int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    ativo = new JSONObject(out.toString("UTF-8")).optBoolean("ativo", false);
                }
                c.disconnect();
            } catch (Exception e) { codigo = -1; }
            final int fCodigo = codigo; final boolean fAtivo = ativo;
            principal.post(new Runnable() { @Override public void run() {
                btConectar.setEnabled(true);
                msgConfig.setTextColor(Color.parseColor("#FCA5A5"));
                if (fCodigo == -1) { msgConfig.setText("Sem conexão com o sistema. Confira a internet do tablet."); return; }
                if (fCodigo == 404) { msgConfig.setText("Loja não encontrada. Confira o código."); return; }
                if (fCodigo != 200) { msgConfig.setText("O sistema não respondeu agora (erro " + fCodigo + "). Tente de novo."); return; }
                if (!fAtivo) { msgConfig.setText("O cardápio de tablet ainda não está ativo nesta loja. Fale com a EstimaFood."); return; }
                prefs.edit().putString("slug", fSlug).putString("servidor", fSrv).putString("senha", pin).apply();
                abrirCardapio();
                if (precisaPermissaoAbrir()) perguntarAbrirSozinho();
            } });
        } });
    }

    private void perguntarAbrirSozinho() {
        new AlertDialog.Builder(this)
            .setTitle("Abrir sozinho ao ligar")
            .setMessage("Para o cardápio abrir sozinho quando o tablet ligar, o Android pede uma permissão. Na próxima tela, ative \"Cardápio de Mesa\" e volte.")
            .setPositiveButton("Liberar agora", new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int w) { pedirPermissaoAbrir(); }
            })
            .setNegativeButton("Depois", null)
            .show();
    }

    private void perguntarServidor() {
        final EditText campo = new EditText(this);
        campo.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        campo.setText(servidor());
        new AlertDialog.Builder(this)
            .setTitle("Endereço do sistema")
            .setMessage("Só mude se o suporte pedir.")
            .setView(comMargem(campo))
            .setPositiveButton("Salvar", new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int w) {
                    String v = campo.getText().toString().trim();
                    while (v.endsWith("/")) v = v.substring(0, v.length() - 1);
                    if (!v.isEmpty() && !v.startsWith("http")) v = "https://" + v;
                    if (!v.isEmpty()) prefs.edit().putString("servidor", v).apply();
                    telaConfig(campoLoja != null ? campoLoja.getText().toString() : null);
                }
            })
            .setNegativeButton("Cancelar", null)
            .show();
    }

    // ───────────────────────── Peças da tela ─────────────────────────
    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private TextView texto(String t, float tam, boolean forte) {
        TextView v = new TextView(this);
        v.setText(t);
        v.setTextColor(Color.WHITE);
        v.setTextSize(TypedValue.COMPLEX_UNIT_SP, tam);
        v.setGravity(Gravity.CENTER);
        if (forte) v.setTypeface(Typeface.create("sans-serif-black", Typeface.NORMAL));
        v.setLineSpacing(0, 1.15f);
        return v;
    }

    private EditText campo(String dica, int tipo) {
        EditText e = new EditText(this);
        e.setHint(dica);
        e.setInputType(tipo);
        e.setSingleLine(true);
        e.setTextColor(Color.WHITE);
        e.setHintTextColor(Color.parseColor("#8A8494"));
        e.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        e.setPadding(dp(18), 0, dp(18), 0);
        GradientDrawable g = new GradientDrawable();
        g.setColor(Color.parseColor("#2A2530"));
        g.setCornerRadius(dp(16));
        g.setStroke(dp(1), Color.parseColor("#3A3441"));
        e.setBackground(g);
        return e;
    }

    private Button botao(String t, boolean principalCor) {
        Button b = new Button(this);
        b.setText(t);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        b.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        GradientDrawable g = new GradientDrawable();
        g.setColor(principalCor ? ROXO : Color.parseColor("#2A2530"));
        g.setCornerRadius(dp(18));
        b.setBackground(g);
        return b;
    }

    private View comMargem(View v) {
        FrameLayout f = new FrameLayout(this);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.leftMargin = dp(24); lp.rightMargin = dp(24); lp.topMargin = dp(8);
        f.addView(v, lp);
        return f;
    }

    private void aviso(String msg) {
        new AlertDialog.Builder(this).setMessage(msg).setPositiveButton("Ok", null).show();
    }
}
