package com.pokat.assistant.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.pokat.assistant.agent.PcRemoteUiState
import com.pokat.assistant.agent.PokatUiState
import com.pokat.assistant.ui.components.PokatIcons
import com.pokat.assistant.ui.theme.LocalPokatColors
import com.pokat.assistant.ui.theme.PokatBrand
import kotlinx.coroutines.delay

@Composable
fun PcRemoteScreen(
    uiState: PokatUiState,
    remoteState: PcRemoteUiState,
    onClose: () -> Unit,
    onDiscover: () -> Unit,
    onPair: (String, String) -> Unit,
    onDisconnect: () -> Unit,
    onRefreshScreen: () -> Unit,
    onToggleAutoRefresh: (Boolean) -> Unit,
    onClickScreen: (Double, Double, String) -> Unit,
    onScrollScreen: (Double) -> Unit,
    onTypeText: (String, Boolean) -> Unit,
    onSendHotkey: (List<String>) -> Unit,
    onRunCommand: (String) -> Unit,
    onSwitchToPcAi: () -> Unit,
) {
    val colors = LocalPokatColors.current
    val paired = uiState.settings.pcRemote.token.isNotBlank() && uiState.settings.pcRemote.baseUrl.isNotBlank()

    var manualUrl by remember(uiState.settings.pcRemote.baseUrl) {
        mutableStateOf(uiState.settings.pcRemote.baseUrl.ifBlank { "http://127.0.0.1:17890" })
    }
    var pinInput by remember { mutableStateOf("") }
    var activeTab by remember { mutableIntStateOf(0) } // 0 = Screen, 1 = Terminal
    var clickMode by remember { mutableStateOf("click") } // click | double_click | right_click
    var typeInput by remember { mutableStateOf("") }
    var cmdInput by remember { mutableStateOf("") }

    LaunchedEffect(paired, activeTab, remoteState.autoRefresh) {
        if (paired && activeTab == 0) {
            onRefreshScreen()
            while (remoteState.autoRefresh) {
                delay(2000L)
                onRefreshScreen()
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding(),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(54.dp)
                .padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onClose) {
                Icon(PokatIcons.Back, contentDescription = "뒤로", tint = colors.ink, modifier = Modifier.size(20.dp))
            }
            Text("PC 리모트", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = colors.ink, modifier = Modifier.weight(1f))
            if (paired) {
                TextButton(onClick = onDisconnect) {
                    Text("연결 해제", fontSize = 12.sp, color = colors.danger)
                }
            }
        }

        Box(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 680.dp)
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (!paired) {
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = colors.surface,
                        border = BorderStroke(1.dp, colors.border),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Windows PC 연결", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = colors.ink)
                            Text(
                                text = "PC Pokat 설정의 '모바일 리모트' 탭에 표시되는 주소와 6자리 PIN을 입력하세요.",
                                fontSize = 12.5.sp,
                                color = colors.inkSub,
                                lineHeight = 18.sp,
                            )
                            OutlinedButton(
                                onClick = onDiscover,
                                enabled = !remoteState.scanning,
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                if (remoteState.scanning) {
                                    CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp, color = PokatBrand)
                                    Spacer(Modifier.width(8.dp))
                                    Text("주변 PC 찾는 중...", color = PokatBrand, fontSize = 13.sp)
                                } else {
                                    Text("주변 PC 자동 찾기", color = PokatBrand, fontSize = 13.sp)
                                }
                            }

                            if (remoteState.discoveredPcs.isNotEmpty()) {
                                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Text("감지된 PC", fontSize = 11.5.sp, color = colors.inkMuted, fontWeight = FontWeight.Medium)
                                    for (pc in remoteState.discoveredPcs) {
                                        val selected = manualUrl == pc.baseUrl
                                        Surface(
                                            shape = RoundedCornerShape(10.dp),
                                            color = if (selected) PokatBrand.copy(alpha = 0.1f) else colors.surfaceAlt,
                                            border = BorderStroke(1.dp, if (selected) PokatBrand else colors.border),
                                            modifier = Modifier.fillMaxWidth().clickable { manualUrl = pc.baseUrl },
                                        ) {
                                            Row(
                                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                            ) {
                                                Column(modifier = Modifier.weight(1f)) {
                                                    Text(pc.hostname, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                                                    Text(pc.baseUrl, fontSize = 11.5.sp, fontFamily = FontFamily.Monospace, color = colors.inkSub)
                                                }
                                                Text(
                                                    text = pc.source,
                                                    fontSize = 10.5.sp,
                                                    fontWeight = FontWeight.SemiBold,
                                                    color = PokatBrand,
                                                    modifier = Modifier
                                                        .clip(RoundedCornerShape(6.dp))
                                                        .background(PokatBrand.copy(alpha = 0.12f))
                                                        .padding(horizontal = 7.dp, vertical = 2.dp),
                                                )
                                            }
                                        }
                                    }
                                }
                            }

                            OutlinedTextField(
                                value = manualUrl,
                                onValueChange = { manualUrl = it },
                                singleLine = true,
                                label = { Text("PC 주소") },
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(10.dp),
                            )
                            OutlinedTextField(
                                value = pinInput,
                                onValueChange = { s -> pinInput = s.filter { it.isDigit() }.take(6) },
                                singleLine = true,
                                label = { Text("6자리 페어링 PIN") },
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(10.dp),
                            )

                            if (!remoteState.error.isNullOrBlank()) {
                                Text(remoteState.error, fontSize = 12.sp, color = colors.danger)
                            }

                            Button(
                                onClick = { onPair(manualUrl, pinInput) },
                                enabled = !remoteState.pairing && pinInput.length == 6,
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = PokatBrand, contentColor = Color.White),
                                modifier = Modifier.fillMaxWidth().height(46.dp),
                            ) {
                                Text(if (remoteState.pairing) "연결 중..." else "연결하기", fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                } else {
                    // Paired header card
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = colors.surface,
                        border = BorderStroke(1.dp, colors.border),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(
                                modifier = Modifier.size(9.dp).clip(CircleShape).background(colors.success)
                            )
                            Spacer(Modifier.width(10.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = uiState.settings.pcRemote.hostName.ifBlank { "연결된 Windows PC" },
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = colors.ink,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = remoteState.activeWindow.ifBlank { uiState.settings.pcRemote.baseUrl },
                                    fontSize = 11.5.sp,
                                    color = colors.inkSub,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            OutlinedButton(
                                onClick = onSwitchToPcAi,
                                shape = RoundedCornerShape(10.dp),
                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                modifier = Modifier.height(34.dp),
                            ) {
                                Text("PC AI로 채팅", fontSize = 11.5.sp, color = PokatBrand, maxLines = 1, softWrap = false)
                            }
                        }
                    }

                    // Mode tabs
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(colors.surfaceAlt)
                            .padding(3.dp),
                    ) {
                        listOf("화면 제어", "PC 터미널").forEachIndexed { idx, label ->
                            val selected = activeTab == idx
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(9.dp))
                                    .background(if (selected) colors.surface else Color.Transparent)
                                    .clickable { activeTab = idx }
                                    .padding(vertical = 9.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    text = label,
                                    fontSize = 13.sp,
                                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                                    color = if (selected) colors.ink else colors.inkSub,
                                )
                            }
                        }
                    }

                    if (!remoteState.error.isNullOrBlank()) {
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = colors.dangerBg,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(remoteState.error, fontSize = 12.sp, color = colors.danger, modifier = Modifier.padding(10.dp))
                        }
                    }

                    if (activeTab == 0) {
                        val bmp = remoteState.screenBitmap
                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = Color.Black,
                            border = BorderStroke(1.dp, colors.border),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            if (bmp != null) {
                                val ratio = (bmp.width.toFloat() / bmp.height.coerceAtLeast(1).toFloat()).coerceIn(0.6f, 2.4f)
                                Image(
                                    bitmap = bmp.asImageBitmap(),
                                    contentDescription = "PC 화면",
                                    contentScale = ContentScale.Fit,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .aspectRatio(ratio)
                                        .pointerInput(clickMode, bmp.width, bmp.height) {
                                            detectTapGestures { offset ->
                                                if (size.width > 0 && size.height > 0) {
                                                    val nx = ((offset.x / size.width.toFloat()) * 1000.0).coerceIn(0.0, 1000.0)
                                                    val ny = ((offset.y / size.height.toFloat()) * 1000.0).coerceIn(0.0, 1000.0)
                                                    onClickScreen(nx, ny, clickMode)
                                                }
                                            }
                                        },
                                )
                            } else {
                                Box(
                                    modifier = Modifier.fillMaxWidth().height(200.dp),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    if (remoteState.loadingScreen) {
                                        CircularProgressIndicator(color = PokatBrand, modifier = Modifier.size(28.dp))
                                    } else {
                                        Text("화면을 불러오려면 새로고침을 누르세요", fontSize = 12.5.sp, color = Color.LightGray)
                                    }
                                }
                            }
                        }

                        // Refresh & Auto-refresh row
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(
                                    onClick = onRefreshScreen,
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                                    modifier = Modifier.height(34.dp),
                                ) {
                                    Text(if (remoteState.loadingScreen) "불러오는 중..." else "새로고침", fontSize = 12.sp, color = colors.ink)
                                }
                                OutlinedButton(
                                    onClick = { onScrollScreen(3.0) },
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                                    modifier = Modifier.height(34.dp),
                                ) {
                                    Text("위", fontSize = 12.sp, color = colors.ink)
                                }
                                OutlinedButton(
                                    onClick = { onScrollScreen(-3.0) },
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                                    modifier = Modifier.height(34.dp),
                                ) {
                                    Text("아래", fontSize = 12.sp, color = colors.ink)
                                }
                            }
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("자동", fontSize = 12.sp, color = colors.inkSub)
                                Switch(
                                    checked = remoteState.autoRefresh,
                                    onCheckedChange = onToggleAutoRefresh,
                                    colors = SwitchDefaults.colors(checkedTrackColor = PokatBrand),
                                )
                            }
                        }

                        // Click mode selector
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                            listOf("click" to "좌클릭", "right_click" to "우클릭", "double_click" to "더블클릭").forEach { (id, lbl) ->
                                val active = clickMode == id
                                Surface(
                                    shape = RoundedCornerShape(10.dp),
                                    color = if (active) PokatBrand.copy(alpha = 0.14f) else colors.surfaceAlt,
                                    border = BorderStroke(1.dp, if (active) PokatBrand else colors.border),
                                    modifier = Modifier.weight(1f).clickable { clickMode = id },
                                ) {
                                    Box(modifier = Modifier.padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
                                        Text(
                                            text = lbl,
                                            fontSize = 12.sp,
                                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                                            color = if (active) PokatBrand else colors.inkSub,
                                        )
                                    }
                                }
                            }
                        }

                        // Text input to PC
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = typeInput,
                                onValueChange = { typeInput = it },
                                singleLine = true,
                                placeholder = { Text("PC로 보낼 텍스트", fontSize = 13.sp) },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(10.dp),
                            )
                            Button(
                                onClick = {
                                    if (typeInput.isNotEmpty()) {
                                        onTypeText(typeInput, true)
                                        typeInput = ""
                                    }
                                },
                                shape = RoundedCornerShape(10.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = PokatBrand),
                                modifier = Modifier.height(48.dp),
                            ) {
                                Text("입력", color = Color.White, fontSize = 13.sp)
                            }
                        }

                        // Quick hotkey chips
                        Row(
                            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            listOf(
                                "Enter" to listOf("enter"),
                                "Esc" to listOf("escape"),
                                "Alt+Tab" to listOf("alt", "tab"),
                                "Win" to listOf("win"),
                                "복사" to listOf("ctrl", "c"),
                                "붙여넣기" to listOf("ctrl", "v"),
                            ).forEach { (label, keys) ->
                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    color = colors.surfaceAlt,
                                    border = BorderStroke(1.dp, colors.border),
                                    modifier = Modifier.clickable { onSendHotkey(keys) },
                                ) {
                                    Text(
                                        text = label,
                                        fontSize = 11.5.sp,
                                        color = colors.ink,
                                        maxLines = 1,
                                        softWrap = false,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                    )
                                }
                            }
                        }
                    } else {
                        // PC Terminal Tab
                        Row(
                            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            listOf(
                                "PC 정보" to "hostname; (Get-CimInstance Win32_OperatingSystem).Caption",
                                "디스크 용량" to "Get-PSDrive -PSProvider FileSystem | Select-Object Name,@{n='FreeGB';e={[math]::Round(\$_.Free/1GB,1)}} | Format-Table -AutoSize",
                                "실행 중인 앱" to "Get-Process | Where-Object { \$_.MainWindowTitle } | Select-Object -First 10 ProcessName,MainWindowTitle | Format-Table -AutoSize",
                            ).forEach { (label, command) ->
                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    color = colors.surfaceAlt,
                                    border = BorderStroke(1.dp, colors.border),
                                    modifier = Modifier.clickable { onRunCommand(command) },
                                ) {
                                    Text(
                                        text = label,
                                        fontSize = 11.5.sp,
                                        color = colors.ink,
                                        maxLines = 1,
                                        softWrap = false,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                    )
                                }
                            }
                        }

                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = cmdInput,
                                onValueChange = { cmdInput = it },
                                singleLine = true,
                                placeholder = { Text("PowerShell 명령 입력", fontSize = 13.sp) },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(10.dp),
                            )
                            Button(
                                onClick = {
                                    val c = cmdInput.trim()
                                    if (c.isNotEmpty()) {
                                        onRunCommand(c)
                                        cmdInput = ""
                                    }
                                },
                                enabled = !remoteState.runningCommand,
                                shape = RoundedCornerShape(10.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = PokatBrand),
                                modifier = Modifier.height(48.dp),
                            ) {
                                Text(if (remoteState.runningCommand) "..." else "실행", color = Color.White, fontSize = 13.sp)
                            }
                        }

                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = Color(0xFF101318),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                text = remoteState.terminalLog.ifBlank { "실행 결과가 여기에 표시됩니다." },
                                fontSize = 11.5.sp,
                                fontFamily = FontFamily.Monospace,
                                color = Color(0xFFE5E7EB),
                                lineHeight = 17.sp,
                                modifier = Modifier.padding(14.dp),
                            )
                        }
                    }
                    Spacer(Modifier.height(16.dp))
                }
            }
        }
    }
}
