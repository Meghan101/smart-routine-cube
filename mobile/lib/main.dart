import 'dart:async';

import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// The same two public values the website uses. Filled in by running:
/// flutter run --dart-define-from-file=../.env
const cloudUrl = String.fromEnvironment('VITE_SUPABASE_URL');
const cloudKey = String.fromEnvironment('VITE_SUPABASE_PUBLISHABLE_KEY');

/// Where Google and GitHub send people back to. Must be on the project's list of allowed redirects.
const signedInLink = 'cubecompanion://signed-in';

const taskFaces = ['TOP', 'RIGHT', 'BOTTOM', 'LEFT'];
const categoryColors = {
  'coding': Color(0xFF1F96DC),
  'study': Color(0xFFA855F7),
  'rest': Color(0xFF0FA87A),
  'planning': Color(0xFFD28E05),
  'reading': Color(0xFFE24D8B),
  'workout': Color(0xFFB4552D),
};

SupabaseClient get cloud => Supabase.instance.client;

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  if (cloudUrl.isNotEmpty) await Supabase.initialize(url: cloudUrl, publishableKey: cloudKey);
  runApp(const CubeApp(home: cloudUrl == '' ? SetupNeeded() : SignInWall()));
}

class CubeApp extends StatelessWidget {
  const CubeApp({super.key, required this.home});
  final Widget home;

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'Cube Companion',
        theme: ThemeData(
          brightness: Brightness.dark,
          colorSchemeSeed: const Color(0xFF1F96DC),
          scaffoldBackgroundColor: const Color(0xFF08090B),
        ),
        home: home,
      );
}

class SetupNeeded extends StatelessWidget {
  const SetupNeeded({super.key});

  @override
  Widget build(BuildContext context) => const Scaffold(
        body: Center(
          child: Padding(
            padding: EdgeInsets.all(32),
            child: Text('Start the app with:\n\nflutter run --dart-define-from-file=../.env', textAlign: TextAlign.center),
          ),
        ),
      );
}

/// Shows the cube to people who are signed in, and the sign-in screen to everyone else.
class SignInWall extends StatelessWidget {
  const SignInWall({super.key});

  @override
  Widget build(BuildContext context) => StreamBuilder(
        stream: cloud.auth.onAuthStateChange,
        builder: (context, _) {
          final user = cloud.auth.currentUser;
          return user == null ? const SignInScreen() : CubeScreen(key: ValueKey(user.id), userId: user.id);
        },
      );
}

class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key});

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  String? _problem;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _try(Future<void> Function() work) async {
    setState(() {
      _busy = true;
      _problem = null;
    });
    String? problem;
    try {
      await work();
    } on AuthException catch (e) {
      problem = e.code == 'invalid_credentials' ? "That email and password don't match." : e.message;
    } catch (_) {
      problem = "Can't reach the cloud. Check your internet connection.";
    }
    if (mounted) {
      setState(() {
        _busy = false;
        _problem = problem;
      });
    }
  }

  void _with(OAuthProvider provider) => _try(() => cloud.auth.signInWithOAuth(provider, redirectTo: signedInLink));

  void _withPassword() => _try(() => cloud.auth.signInWithPassword(email: _email.text.trim(), password: _password.text));

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    const gap = SizedBox(height: 12);
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 400),
              child: AutofillGroup(
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Text('Sign in', style: text.headlineMedium),
                  const SizedBox(height: 24),
                  OutlinedButton(onPressed: _busy ? null : () => _with(OAuthProvider.google), child: const Text('Continue with Google')),
                  gap,
                  OutlinedButton(onPressed: _busy ? null : () => _with(OAuthProvider.github), child: const Text('Continue with GitHub')),
                  const SizedBox(height: 24),
                  TextField(
                    controller: _email,
                    keyboardType: TextInputType.emailAddress,
                    autofillHints: const [AutofillHints.email],
                    autocorrect: false,
                    decoration: const InputDecoration(labelText: 'Email', border: OutlineInputBorder()),
                  ),
                  gap,
                  TextField(
                    controller: _password,
                    obscureText: true,
                    autofillHints: const [AutofillHints.password],
                    onSubmitted: (_) => _withPassword(),
                    decoration: const InputDecoration(labelText: 'Password', border: OutlineInputBorder()),
                  ),
                  if (_problem != null) ...[
                    gap,
                    Text(_problem!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                  ],
                  gap,
                  FilledButton(onPressed: _busy ? null : _withPassword, child: const Text('Sign in')),
                  const SizedBox(height: 24),
                  Text('New here? Create your account on the website first.', style: text.bodySmall, textAlign: TextAlign.center),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Seconds spent on each side since midnight, including the session in progress.
Map<String, int> secondsToday(List<dynamic> sessions, {required DateTime now, String? openFace, int? openSince}) {
  final midnight = DateTime(now.year, now.month, now.day).millisecondsSinceEpoch;
  final totals = {for (final face in taskFaces) face: 0};
  void add(String face, int start, int end) {
    final from = start > midnight ? start : midnight;
    if (end > from) totals[face] = totals[face]! + (end - from) ~/ 1000;
  }

  for (final s in sessions) {
    add(s['face'] as String, (s['start'] as num).toInt(), (s['end'] as num).toInt());
  }
  if (openFace != null && openSince != null) add(openFace, openSince, now.millisecondsSinceEpoch);
  return totals;
}

String formatTimer(int seconds) {
  final h = seconds ~/ 3600, m = seconds % 3600 ~/ 60, s = seconds % 60;
  return h > 0 ? '${h}h ${'$m'.padLeft(2, '0')}m' : '${m}m ${'$s'.padLeft(2, '0')}s';
}

class CubeScreen extends StatefulWidget {
  const CubeScreen({super.key, required this.userId});
  final String userId;

  @override
  State<CubeScreen> createState() => _CubeScreenState();
}

class _CubeScreenState extends State<CubeScreen> {
  Map<String, dynamic>? _row;
  Map<String, dynamic> _faces = {};
  List<dynamic> _sessions = [];
  bool _failed = false;

  /// How far this phone's clock is ahead of the cloud's.
  Duration _skew = Duration.zero;
  bool _wasOnline = true;
  late final RealtimeChannel _changes;
  late final Timer _clock;
  late final AppLifecycleListener _lifecycle;

  @override
  void initState() {
    super.initState();
    _changes = cloud
        .channel('phone-${widget.userId}')
        .onPostgresChanges(
          event: PostgresChangeEvent.update,
          schema: 'public',
          table: 'cubes',
          filter: PostgresChangeFilter(type: PostgresChangeFilterType.eq, column: 'user_id', value: widget.userId),
          callback: (change) => _receive(change.newRecord),
        )
        .subscribe((status, _) {
      if (status == RealtimeSubscribeStatus.subscribed) _load();
    });
    _load();
    _clock = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
    _lifecycle = AppLifecycleListener(onResume: _load);
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _clock.cancel();
    cloud.removeChannel(_changes);
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final data = await cloud.rpc('open_cube') as Map<String, dynamic>;
      if (!mounted) return;
      setState(() {
        _skew = DateTime.now().difference(DateTime.parse(data['now'] as String));
        _row = data['cube'] as Map<String, dynamic>;
        _faces = data['faces'] as Map<String, dynamic>;
        _sessions = data['sessions'] as List;
        _failed = false;
      });
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  void _receive(Map<String, dynamic> row) {
    final old = _row;
    if (!mounted || old == null) return;
    setState(() => _row = row);
    if (row['config_version'] != old['config_version'] || row['history_version'] != old['history_version']) _load();
  }

  void _tick() {
    if (_row == null || _failed) {
      if (DateTime.now().second % 5 == 0) _load();
      return;
    }
    final online = _online;
    if (!online && _wasOnline) _load();   // files away the session the cube was in the middle of
    _wasOnline = online;
    setState(() {});
  }

  DateTime _local(Object? time) => DateTime.parse(time as String).add(_skew).toLocal();

  bool get _online {
    final limit = Duration(seconds: _row!['mode'] == 'device' ? 25 : 150);
    return DateTime.now().difference(_local(_row!['last_seen'])) < limit;
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          title: const Text('Cube Companion'),
          actions: [
            Text(_failed ? 'No connection' : _row == null ? '' : _online ? 'Cube on' : 'Cube off'),
            IconButton(tooltip: 'Sign out', icon: const Icon(Icons.logout), onPressed: () => cloud.auth.signOut(scope: SignOutScope.local)),
          ],
        ),
        body: _row == null
            ? Center(child: Text(_failed ? "Can't reach the cloud. Trying again…" : 'Loading…'))
            : _content(context, _row!),
      );

  Widget _content(BuildContext context, Map<String, dynamic> row) {
    final text = Theme.of(context).textTheme;
    final now = DateTime.now();
    final face = row['face'] as String;
    final open = row['open_since'] == null || !_online ? null : _local(row['open_since']);
    final today = secondsToday(_sessions, now: now, openFace: face, openSince: open?.millisecondsSinceEpoch);
    final title = switch (face) {
      'FRONT' => 'Sleeping',
      'BACK' => 'Showing today',
      _ => _faces[face]['name'] as String,
    };

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(children: [
                Text(title, style: text.titleLarge, textAlign: TextAlign.center),
                const SizedBox(height: 8),
                Text(open == null ? 'Not tracking' : formatTimer(now.difference(open).inSeconds.clamp(0, 1 << 31)), style: text.headlineMedium),
              ]),
            ),
          ),
          const SizedBox(height: 16),
          Text('Today', style: text.titleMedium),
          const SizedBox(height: 8),
          for (final id in taskFaces) GoalRow(config: _faces[id] as Map<String, dynamic>, seconds: today[id]!),
        ],
      ),
    );
  }
}

class GoalRow extends StatelessWidget {
  const GoalRow({super.key, required this.config, required this.seconds});
  final Map<String, dynamic> config;
  final int seconds;

  @override
  Widget build(BuildContext context) {
    final goal = (config['goalMinutes'] as num).toInt() * 60;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(config['name'] as String, overflow: TextOverflow.ellipsis)),
          Text(goal == 0 ? '${seconds ~/ 60} min' : '${seconds ~/ 60} of ${goal ~/ 60} min'),
        ]),
        const SizedBox(height: 6),
        LinearProgressIndicator(
          value: goal == 0 ? 0 : (seconds / goal).clamp(0, 1).toDouble(),
          color: categoryColors[config['category']],
        ),
      ]),
    );
  }
}
