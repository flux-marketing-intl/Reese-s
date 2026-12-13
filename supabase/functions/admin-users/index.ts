import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  enforceRateLimit,
  getClientIpKey,
  handlePreflightOrForbiddenOrigin,
} from '../_shared/security.ts';

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

Deno.serve(async (req: Request) => {
  const { corsHeaders, earlyResponse } = handlePreflightOrForbiddenOrigin(req, {
    allowHeaders: 'authorization, x-client-info, apikey, content-type',
  });
  if (earlyResponse) return earlyResponse;

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const ipLimited = await enforceRateLimit(
    null,
    { bucket: `admin:ip:${getClientIpKey(req)}`, maxRequests: 40, windowSeconds: 60 },
    corsHeaders,
  );
  if (ipLimited) return ipLimited;

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: 'Server environment is missing Supabase credentials' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return json({ error: 'Missing authorization token' }, 401);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const {
    data: { user: caller },
    error: authError,
  } = await adminClient.auth.getUser(token);

  if (authError || !caller) {
    return json({ error: 'Invalid or expired session' }, 401);
  }

  const [{ data: callerProfile }, { data: callerRole }] = await Promise.all([
    adminClient.from('profiles').select('id, full_name, email, is_active').eq('id', caller.id).single(),
    adminClient.from('user_roles').select('role').eq('user_id', caller.id).single(),
  ]);

  if (!callerProfile?.is_active || callerRole?.role !== 'admin') {
    return json({ error: 'Admin privileges required' }, 403);
  }

  const adminLimited = await enforceRateLimit(
    adminClient,
    { bucket: `admin:user:${caller.id}`, maxRequests: 30, windowSeconds: 60 },
    corsHeaders,
  );
  if (adminLimited) return adminLimited;

  const actorName = callerProfile.full_name || callerProfile.email || 'Admin';

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const action = String(body.action ?? '');

  try {
    if (action === 'list') {
      const [{ data: profiles, error: pErr }, { data: roles, error: rErr }] = await Promise.all([
        adminClient
          .from('profiles')
          .select('id, full_name, email, is_active, created_at, updated_at')
          .order('created_at', { ascending: false }),
        adminClient.from('user_roles').select('user_id, role'),
      ]);

      if (pErr) return json({ error: pErr.message }, 500);
      if (rErr) return json({ error: rErr.message }, 500);

      const roleMap = new Map((roles ?? []).map((r) => [r.user_id, r.role]));
      const users = (profiles ?? []).map((p) => ({
        ...p,
        role: roleMap.get(p.id) ?? 'lead_updater',
      }));

      return json({ users });
    }

    if (action === 'create') {
      const fullName = String(body.fullName ?? '').trim();
      const email = String(body.email ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      const role = body.role === 'admin' ? 'admin' : body.role === 'lead_updater' ? 'lead_updater' : null;

      if (!fullName || !email || password.length < 8 || !role) {
        return json({ error: 'Provide name, valid email, role, and password (min 8 chars)' }, 400);
      }

      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });

      if (createErr || !created.user) {
        return json({ error: createErr?.message ?? 'Failed to create auth user' }, 400);
      }

      const newUserId = created.user.id;
      const { error: profErr } = await adminClient.from('profiles').insert({
        id: newUserId,
        full_name: fullName,
        email,
        is_active: true,
      });

      if (profErr) {
        await adminClient.auth.admin.deleteUser(newUserId);
        return json({ error: profErr.message }, 500);
      }

      const { error: roleErr } = await adminClient.from('user_roles').insert({
        user_id: newUserId,
        role,
      });

      if (roleErr) {
        await adminClient.auth.admin.deleteUser(newUserId);
        return json({ error: roleErr.message }, 500);
      }

      await adminClient.from('activity_log').insert({
        actor_id: caller.id,
        actor_name: actorName,
        action: 'user_created',
        entity_type: 'profiles',
        entity_id: newUserId,
        details: { email, full_name: fullName, role },
      });

      return json({
        user: {
          id: newUserId,
          full_name: fullName,
          email,
          role,
          is_active: true,
          created_at: created.user.created_at,
        },
      });
    }

    if (action === 'update_password') {
      const userId = String(body.userId ?? '');
      const password = String(body.password ?? '');
      if (!userId || password.length < 8) {
        return json({ error: 'Valid userId and password (min 8 chars) required' }, 400);
      }

      const { error: updErr } = await adminClient.auth.admin.updateUserById(userId, { password });
      if (updErr) return json({ error: updErr.message }, 400);

      const { data: targetProfile } = await adminClient
        .from('profiles')
        .select('email, full_name')
        .eq('id', userId)
        .single();

      await adminClient.from('activity_log').insert({
        actor_id: caller.id,
        actor_name: actorName,
        action: 'user_password_changed',
        entity_type: 'profiles',
        entity_id: userId,
        details: { email: targetProfile?.email ?? '' },
      });

      return json({ ok: true });
    }

    if (action === 'update_role') {
      const userId = String(body.userId ?? '');
      const role = body.role === 'admin' ? 'admin' : body.role === 'lead_updater' ? 'lead_updater' : null;
      if (!userId || !role) {
        return json({ error: 'Valid userId and role required' }, 400);
      }
      if (userId === caller.id && role !== 'admin') {
        return json({ error: 'You cannot demote your own admin account' }, 400);
      }

      const { data: prev } = await adminClient
        .from('user_roles')
        .select('role')
        .eq('user_id', userId)
        .single();

      const { error: roleErr } = await adminClient
        .from('user_roles')
        .upsert({ user_id: userId, role }, { onConflict: 'user_id' });

      if (roleErr) return json({ error: roleErr.message }, 500);

      await adminClient.from('activity_log').insert({
        actor_id: caller.id,
        actor_name: actorName,
        action: 'user_role_changed',
        entity_type: 'user_roles',
        entity_id: userId,
        details: { from: prev?.role ?? null, to: role },
      });

      return json({ ok: true });
    }

    if (action === 'toggle_active') {
      const userId = String(body.userId ?? '');
      const isActive = Boolean(body.isActive);
      if (!userId) return json({ error: 'userId required' }, 400);
      if (userId === caller.id && !isActive) {
        return json({ error: 'You cannot deactivate your own account' }, 400);
      }

      const { error: banErr } = await adminClient.auth.admin.updateUserById(userId, {
        ban_duration: isActive ? 'none' : '876000h',
      });
      if (banErr) return json({ error: banErr.message }, 400);

      const { error: profErr } = await adminClient
        .from('profiles')
        .update({ is_active: isActive })
        .eq('id', userId);
      if (profErr) return json({ error: profErr.message }, 500);

      await adminClient.from('activity_log').insert({
        actor_id: caller.id,
        actor_name: actorName,
        action: isActive ? 'user_reactivated' : 'user_deactivated',
        entity_type: 'profiles',
        entity_id: userId,
        details: { is_active: isActive },
      });

      return json({ ok: true });
    }

    if (action === 'regenerate_ingest_key') {
      const randomBytes = new Uint8Array(20);
      crypto.getRandomValues(randomBytes);
      const hex = Array.from(randomBytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const apiKey = 'rk_live_' + hex;
      const keyHash = await sha256Hex(apiKey);
      const preview = 'rk_live_••••••••' + apiKey.slice(-4);

      const { error: updErr } = await adminClient
        .from('settings')
        .update({
          ingest_api_key_hash: keyHash,
          ingest_api_key_preview: preview,
          updated_by: caller.id,
        })
        .eq('id', 1);

      if (updErr) return json({ error: updErr.message }, 500);

      await adminClient.from('activity_log').insert({
        actor_id: caller.id,
        actor_name: actorName,
        action: 'ingest_key_regenerated',
        entity_type: 'settings',
        entity_id: '1',
        details: { preview },
      });

      return json({ apiKey, preview });
    }

    return json({ error: 'Unknown action: ' + action }, 400);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : 'Unexpected server error' }, 500);
  }
});
