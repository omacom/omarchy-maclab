package detect

// ChipConfiguration describes a combination sold for a board. A binned
// chip has fewer active CPU or GPU cores than the full version of that chip.
type ChipConfiguration struct {
	CPU, GPU int
	Bin      string
}

// Configurations follows Apple's Tech Specs. List the full chip last on
// shared boards. Keep the pairs intact: taking a product of the available
// CPU and GPU counts would invent Macs. See, for example, 111902 (M1 Pro),
// 111340 (M2 Pro), 117736 (M3 Max), 121553 (M4 Max) and 148301 (M5).
// This inventory is independent of the lab's device/lease detection.
func Configurations(board string) []ChipConfiguration {
	switch board {
	case "j313":
		return shared([2]int{8, 7}, [2]int{8, 8})
	case "j314s":
		return shared([2]int{8, 14}, [2]int{10, 14}, [2]int{10, 16})
	case "j314c", "j316c", "j375c":
		return shared([2]int{10, 24}, [2]int{10, 32})
	case "j375d":
		return shared([2]int{20, 48}, [2]int{20, 64})
	case "j413", "j613":
		return shared([2]int{8, 8}, [2]int{8, 10})
	case "j414s", "j474s":
		return shared([2]int{10, 16}, [2]int{12, 19})
	case "j414c", "j416c", "j475c":
		return shared([2]int{12, 30}, [2]int{12, 38})
	case "j475d", "j180d":
		return shared([2]int{24, 60}, [2]int{24, 76})
	case "j514s":
		return shared([2]int{11, 14}, [2]int{12, 18})
	case "j575d":
		return shared([2]int{28, 60}, [2]int{32, 80})
	case "j713", "j813":
		return shared([2]int{10, 8}, [2]int{10, 10})
	case "j773s", "j614s":
		return shared([2]int{12, 16}, [2]int{14, 20})
	case "j614c", "j616c", "j575c":
		return shared([2]int{14, 32}, [2]int{16, 40})
	case "j873s", "j714s", "k114s":
		return shared([2]int{15, 16}, [2]int{18, 20})
	case "j714c", "j716c", "j775c", "k114c", "k116c":
		return shared([2]int{18, 32}, [2]int{18, 40})
	case "j775d":
		return shared([2]int{30, 64}, [2]int{36, 80})
	case "k116s":
		return []ChipConfiguration{{18, 20, "full"}}
	case "j804":
		return []ChipConfiguration{{12, 12, "full"}}
	}
	cpu, gpu, ok := OneConfiguration(board)
	if !ok {
		return nil
	}
	bin := "full"
	switch board {
	case "j457", "j433", "j623", // two-port iMac
		"j514m", "j516m", // 14/30 M3 Max
		"j700": // A18 Pro with five GPU cores
		bin = "binned"
	}
	return []ChipConfiguration{{cpu, gpu, bin}}
}

func shared(pairs ...[2]int) []ChipConfiguration {
	choices := make([]ChipConfiguration, len(pairs))
	for i, pair := range pairs {
		choices[i] = ChipConfiguration{pair[0], pair[1], "binned"}
	}
	choices[len(choices)-1].Bin = "full"
	return choices
}

// ChipBin describes the board's options, never a particular run.
func ChipBin(board string) string {
	configs := Configurations(board)
	switch len(configs) {
	case 0:
		return "unknown"
	case 1:
		return configs[0].Bin
	default:
		return "mixed"
	}
}
