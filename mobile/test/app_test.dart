import 'package:cube_companion/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('the sign-in screen offers Google, GitHub and email', (tester) async {
    await tester.pumpWidget(const CubeApp(home: SignInScreen()));
    for (final label in ['Continue with Google', 'Continue with GitHub', 'Email', 'Password']) {
      expect(find.text(label), findsOneWidget);
    }
  });

  testWidgets('a task with no goal shows plain minutes', (tester) async {
    await tester.pumpWidget(const CubeApp(home: Scaffold(body: GoalRow(config: {'name': 'Chores', 'category': 'workout', 'goalMinutes': 0}, seconds: 125))));
    expect(find.text('2 min'), findsOneWidget);
  });

  test('today starts at midnight and includes the running session', () {
    final now = DateTime(2026, 12, 17, 1, 0);
    int at(int hour, int minute) => DateTime(2026, 12, 17, hour, minute).millisecondsSinceEpoch;
    final totals = secondsToday(
      [{'face': 'TOP', 'start': at(0, 0) - 1800000, 'end': at(0, 30)}],
      now: now,
      openFace: 'LEFT',
      openSince: at(0, 50),
    );
    expect(totals, {'TOP': 1800, 'RIGHT': 0, 'BOTTOM': 0, 'LEFT': 600});
  });

  test('timers read naturally', () {
    expect(formatTimer(2435), '40m 35s');
    expect(formatTimer(3900), '1h 05m');
  });
}
